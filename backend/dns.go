package main

import (
	"encoding/binary"
	"log"
	"net"
	"strings"
	"time"
)

// startDNSServer runs a minimal UDP DNS forwarder that returns 0.0.0.0 for
// blocked domains and forwards everything else to an upstream resolver.
func startDNSServer(addr string, engine *Engine, stats *Stats, logs *LogBuffer) error {
	conn, err := net.ListenPacket("udp", addr)
	if err != nil {
		return err
	}
	defer conn.Close()
	upstream := "8.8.8.8:53"
	buf := make([]byte, 4096)
	for {
		n, client, err := conn.ReadFrom(buf)
		if err != nil {
			continue
		}
		msg := make([]byte, n)
		copy(msg, buf[:n])
		go handleDNSQuery(conn, client, msg, engine, stats, logs, upstream)
	}
}

func handleDNSQuery(conn net.PacketConn, client net.Addr, msg []byte, engine *Engine, stats *Stats, logs *LogBuffer, upstream string) {
	if len(msg) < 12 {
		return
	}
	name, qStart := dnsName(msg, 12)
	// dnsName returns the offset right after the QNAME terminator, so the
	// question ends 4 bytes later (QTYPE + QCLASS).
	qEnd := qStart + 4
	if qEnd > len(msg) {
		forwardDNS(conn, client, msg, upstream)
		return
	}
	qtype := binary.BigEndian.Uint16(msg[qStart : qStart+2])
	host := strings.TrimSuffix(name, ".")
	blocked := host != "" && engine.MatchHost(host)
	log.Printf("dns query %s qtype=%d blocked=%v", host, qtype, blocked)
	if blocked {
		if stats != nil {
			stats.AddBlocked()
		}
		if logs != nil {
			logs.Append(LogEntry{
				Scheme:  "dns",
				Host:    host,
				Blocked: true,
				Rule:    "dns",
			})
		}
		resp := buildDNSBlockResponse(msg, qEnd, qtype)
		_, _ = conn.WriteTo(resp, client)
		return
	}
	forwardDNS(conn, client, msg, upstream)
}

func forwardDNS(conn net.PacketConn, client net.Addr, msg []byte, upstream string) {
	uconn, err := net.Dial("udp", upstream)
	if err != nil {
		return
	}
	defer uconn.Close()
	_ = uconn.SetDeadline(time.Now().Add(5 * time.Second))
	if _, err := uconn.Write(msg); err != nil {
		return
	}
	buf := make([]byte, 4096)
	n, err := uconn.Read(buf)
	if err != nil {
		return
	}
	_, _ = conn.WriteTo(buf[:n], client)
}

// dnsName reads a (possibly compressed) DNS name starting at offset, returning
// the dotted name and the offset just past the name within the original buffer.
func dnsName(msg []byte, offset int) (string, int) {
	var labels []string
	pos := offset
	jumped := false
	lastPos := offset
	for {
		if pos >= len(msg) {
			break
		}
		length := int(msg[pos])
		if length == 0 {
			if !jumped {
				lastPos = pos + 1
			}
			break
		}
		if length&0xc0 == 0xc0 {
			if pos+1 >= len(msg) {
				break
			}
			ptr := int(binary.BigEndian.Uint16(msg[pos:pos+2])) & 0x3fff
			if !jumped {
				lastPos = pos + 2
			}
			pos = ptr
			jumped = true
			continue
		}
		pos++
		if pos+length > len(msg) {
			break
		}
		labels = append(labels, string(msg[pos:pos+length]))
		pos += length
		if !jumped {
			lastPos = pos
		}
	}
	return strings.Join(labels, "."), lastPos
}

func buildDNSBlockResponse(query []byte, qEnd int, qtype uint16) []byte {
	if qEnd > len(query) {
		qEnd = len(query)
	}
	question := query[12:qEnd]
	resp := make([]byte, 0, 12+len(question)+28)
	// header
	resp = append(resp, query[0:2]...)                 // ID
	resp = binary.BigEndian.AppendUint16(resp, 0x8180) // flags
	resp = binary.BigEndian.AppendUint16(resp, 1)      // QDCOUNT
	switch qtype {
	case 1: // A -> 0.0.0.0
		resp = binary.BigEndian.AppendUint16(resp, 1) // ANCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // NSCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // ARCOUNT
		resp = append(resp, question...)
		resp = binary.BigEndian.AppendUint16(resp, 0xc00c)
		resp = binary.BigEndian.AppendUint16(resp, 1)
		resp = binary.BigEndian.AppendUint16(resp, 1)
		resp = binary.BigEndian.AppendUint32(resp, 60)
		resp = binary.BigEndian.AppendUint16(resp, 4)
		resp = append(resp, 0, 0, 0, 0)
	case 28: // AAAA -> ::
		resp = binary.BigEndian.AppendUint16(resp, 1) // ANCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // NSCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // ARCOUNT
		resp = append(resp, question...)
		resp = binary.BigEndian.AppendUint16(resp, 0xc00c)
		resp = binary.BigEndian.AppendUint16(resp, 28)
		resp = binary.BigEndian.AppendUint16(resp, 1)
		resp = binary.BigEndian.AppendUint32(resp, 60)
		resp = binary.BigEndian.AppendUint16(resp, 16)
		resp = append(resp, make([]byte, 16)...)
	default: // HTTPS/SVCB, PTR, ... -> empty NOERROR (NODATA)
		resp = binary.BigEndian.AppendUint16(resp, 0) // ANCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // NSCOUNT
		resp = binary.BigEndian.AppendUint16(resp, 0) // ARCOUNT
		resp = append(resp, question...)
	}
	return resp
}
