import { invoke } from "@tauri-apps/api/core";
import { isAndroid, isTauri } from "./platform";

export type VpnState =
  | "running"
  | "stopped"
  | "permission_required"
  | "unavailable";

export interface VpnStatus {
  status: VpnState;
  permissionGranted: boolean;
}

/** The VPN bridge only exists in Android builds. */
export const vpnSupported = isTauri && isAndroid;

async function call(command: "status" | "start" | "stop"): Promise<VpnStatus | null> {
  if (!vpnSupported) return null;
  try {
    return await invoke<VpnStatus>(`plugin:adblock-vpn|${command}`);
  } catch {
    return null;
  }
}

export const getVpnStatus = () => call("status");
export const startVpn = () => call("start");
export const stopVpn = () => call("stop");
