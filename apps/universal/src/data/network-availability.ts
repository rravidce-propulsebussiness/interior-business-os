// Do not treat a stale reachability result as an active connection during
// Wi-Fi/mobile handoff. Some platforms omit the reachability observation.
export function networkAvailable(network: {
  isConnected?: boolean | undefined;
  isInternetReachable?: boolean | undefined;
}) {
  return network.isConnected === true && network.isInternetReachable !== false;
}
