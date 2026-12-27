"""Bounded, read-only Android 15 default-network observations for a fresh AVD.

The parser follows AOSP android15-release ConnectivityService.dumpNetworks,
NetworkAgentInfo.toString and NetworkCapabilities.toString. Fixtures exercise
that format; they are not a claim that a device observation has occurred.
No network identifier, address, SSID, UID, package or raw dump is returned.
"""
import os
import math
import re
import selectors
import subprocess
import time

MAX_DUMP_BYTES = 262144
MAX_STDERR_BYTES = 4096
COMMAND_TIMEOUT = 15
MAX_NETWORKS = 32
NETWORK_COMMAND = ('shell', 'dumpsys', 'connectivity', '--short')
TRANSPORTS = frozenset({
    'CELLULAR', 'WIFI', 'BLUETOOTH', 'ETHERNET', 'VPN', 'WIFI_AWARE',
    'LOWPAN', 'TEST', 'USB', 'THREAD', 'SATELLITE',
})
CAPABILITIES = frozenset({
    'MMS', 'SUPL', 'DUN', 'FOTA', 'IMS', 'CBS', 'WIFI_P2P', 'IA', 'RCS',
    'XCAP', 'EIMS', 'NOT_METERED', 'INTERNET', 'NOT_RESTRICTED', 'TRUSTED',
    'NOT_VPN', 'VALIDATED', 'CAPTIVE_PORTAL', 'NOT_ROAMING', 'FOREGROUND',
    'NOT_CONGESTED', 'NOT_SUSPENDED', 'OEM_PAID', 'MCX', 'PARTIAL_CONNECTIVITY',
    'TEMPORARILY_NOT_METERED', 'OEM_PRIVATE', 'VEHICLE_INTERNAL',
    'NOT_VCN_MANAGED', 'ENTERPRISE', 'VSIM', 'BIP', 'HEAD_UNIT', 'MMTEL',
    'PRIORITIZE_LATENCY', 'PRIORITIZE_BANDWIDTH', 'LOCAL_NETWORK',
    'NOT_BANDWIDTH_CONSTRAINED',
})
ERROR_REASONS = frozenset({
    'unrecognized-error', 'untrusted-device', 'provenance-unavailable',
    'output-limit', 'stderr-limit', 'timeout', 'command-failed',
    'invalid-encoding', 'unknown-format', 'ambiguous-state',
    'unknown-transport', 'unknown-capability', 'network-limit',
    'evidence-limit', 'offline-unsettled', 'online-unsettled',
})


class NetworkObservationError(RuntimeError):
    def __init__(self, reason):
        self.reason = reason if reason in ERROR_REASONS else 'unrecognized-error'
        super().__init__('Android default-network observation failed: ' + self.reason)


def public_network_state(state):
    """Copy only the exact validated public schema into retained diagnostics."""
    booleans = (
        'defaultNetworkPresent', 'defaultInternetCapable', 'defaultValidated', 'disconnected',
    )
    counts = (
        'currentNetworkCount', 'internetCapableNetworkCount', 'validatedInternetNetworkCount',
    )
    lists = ('defaultTransports', 'observedTransports')
    if not isinstance(state, dict) or set(state) != set(booleans + counts + lists):
        raise NetworkObservationError('unknown-format')
    if any(type(state[key]) is not bool for key in booleans):
        raise NetworkObservationError('unknown-format')
    if any(type(state[key]) is not int or not 0 <= state[key] <= MAX_NETWORKS for key in counts):
        raise NetworkObservationError('unknown-format')
    for key in lists:
        names = state[key]
        if (not isinstance(names, list) or len(names) > len(TRANSPORTS) or
                any(not isinstance(name, str) or name not in TRANSPORTS for name in names) or
                names != sorted(set(names))):
            raise NetworkObservationError('unknown-transport')
    current, internet, validated = (state[key] for key in counts)
    if (not validated <= internet <= current or
            not set(state['defaultTransports']) <= set(state['observedTransports']) or
            bool(current) != bool(state['observedTransports']) or
            state['defaultNetworkPresent'] != bool(state['defaultTransports']) or
            (state['defaultInternetCapable'] and (not state['defaultNetworkPresent'] or internet == 0)) or
            (state['defaultValidated'] and (not state['defaultInternetCapable'] or validated == 0)) or
            state['disconnected'] != (not state['defaultNetworkPresent'] and internet == 0)):
        raise NetworkObservationError('ambiguous-state')
    return {**{key: state[key] for key in booleans + counts},
            **{key: list(state[key]) for key in lists}}


def parse_network_dump(value):
    if not isinstance(value, str):
        raise NetworkObservationError('unknown-format')
    try:
        size = len(value.encode('utf-8', 'strict'))
    except UnicodeError:
        raise NetworkObservationError('invalid-encoding') from None
    if size > MAX_DUMP_BYTES:
        raise NetworkObservationError('output-limit')
    if '\x00' in value:
        raise NetworkObservationError('unknown-format')
    raw_lines = value.splitlines()
    lines = [line.strip() for line in raw_lines]
    defaults = [line for line in lines if line.startswith('Active default network:')]
    if len(defaults) != 1:
        raise NetworkObservationError('ambiguous-state')
    match = re.fullmatch(r'Active default network: (none|[1-9][0-9]{0,9})', defaults[0])
    if not match:
        raise NetworkObservationError('unknown-format')
    default = None if match[1] == 'none' else int(match[1])
    if default is not None and default > 2147483647:
        raise NetworkObservationError('unknown-format')
    if lines.count('Current Networks:') != 1 or lines.count('Status for known UIDs:') != 1:
        raise NetworkObservationError('unknown-format')
    start, end = lines.index('Current Networks:'), lines.index('Status for known UIDs:')
    if end <= start or lines.index(defaults[0]) >= start:
        raise NetworkObservationError('unknown-format')
    networks = {}
    nested_section = None
    for raw_line in raw_lines[start + 1:end]:
        line = raw_line.strip()
        indent = len(raw_line) - len(raw_line.lstrip())
        if not line:
            continue
        if not line.startswith('NetworkAgentInfo'):
            # The known AOSP subordinate sections never count as another
            # network. An unknown section/agent format cannot appear empty.
            if not networks:
                raise NetworkObservationError('unknown-format')
            if indent == 4 and (
                line in ('Nat464Xlat:', 'Inactivity Timers:') or
                re.fullmatch(r'Requests: REQUEST:[0-9]+ LISTEN:[0-9]+ BACKGROUND_REQUEST:[0-9]+ total:[0-9]+', line)
            ):
                nested_section = line
            elif indent < 6 or nested_section is None:
                raise NetworkObservationError('unknown-format')
            continue
        if indent != 2:
            raise NetworkObservationError('unknown-format')
        nested_section = None
        if len(networks) >= MAX_NETWORKS:
            raise NetworkObservationError('network-limit')
        row = re.fullmatch(
            r'NetworkAgentInfo\{network\{([1-9][0-9]{0,9})\} .*  nc\{(\[.*\])\}'
            r'\s+factorySerialNumber=-?[0-9]+\}', line,
        )
        if not row or line.count('  nc{') != 1:
            raise NetworkObservationError('unknown-format')
        identity = int(row[1])
        if identity > 2147483647 or identity in networks:
            raise NetworkObservationError('ambiguous-state')
        capabilities = row[2]
        transport = re.match(r'\[ Transports: ([A-Z_]+(?:\|[A-Z_]+)*)(?= |\])', capabilities)
        if not transport or capabilities.count('Transports:') != 1:
            raise NetworkObservationError('unknown-transport')
        transport_names = transport[1].split('|')
        if len(set(transport_names)) != len(transport_names) or not set(transport_names) <= TRANSPORTS:
            raise NetworkObservationError('unknown-transport')
        caps = re.search(r' Capabilities: ([A-Z_]+(?:&[A-Z_]+)*)(?= |\])', capabilities)
        if capabilities.count('Capabilities:') > 1 or ('Capabilities:' in capabilities and not caps):
            raise NetworkObservationError('unknown-capability')
        cap_names = caps[1].split('&') if caps else []
        if len(set(cap_names)) != len(cap_names) or not set(cap_names) <= CAPABILITIES:
            raise NetworkObservationError('unknown-capability')
        internet, validated = 'INTERNET' in cap_names, 'VALIDATED' in cap_names
        if validated and not internet:
            raise NetworkObservationError('ambiguous-state')
        networks[identity] = {
            'transports': sorted(transport_names),
            'internetCapable': internet, 'validated': validated,
        }
    if default is not None and default not in networks:
        raise NetworkObservationError('ambiguous-state')
    selected = networks.get(default)
    internet_count = sum(state['internetCapable'] for state in networks.values())
    return public_network_state({
        'defaultNetworkPresent': default is not None,
        'defaultTransports': selected['transports'] if selected else [],
        'defaultInternetCapable': selected['internetCapable'] if selected else False,
        'defaultValidated': selected['validated'] if selected else False,
        'observedTransports': sorted({name for state in networks.values() for name in state['transports']}),
        'currentNetworkCount': len(networks),
        'internetCapableNetworkCount': internet_count,
        'validatedInternetNetworkCount': sum(state['validated'] for state in networks.values()),
        # A default-less but still internet-capable network is not accepted as offline.
        'disconnected': default is None and internet_count == 0,
    })


def read_default_network(serial, timeout=COMMAND_TIMEOUT):
    if (not isinstance(serial, str) or not re.fullmatch(r'emulator-[0-9]+', serial) or
            type(timeout) not in (int, float) or not math.isfinite(timeout) or
            not 0 < timeout <= COMMAND_TIMEOUT):
        raise NetworkObservationError('untrusted-device')
    process = None
    selector = selectors.DefaultSelector()
    output = bytearray()
    stderr_bytes = 0
    deadline = time.monotonic() + timeout
    try:
        process = subprocess.Popen(
            ['adb', '-s', serial, *NETWORK_COMMAND],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        selector.register(process.stdout, selectors.EVENT_READ, 'stdout')
        selector.register(process.stderr, selectors.EVENT_READ, 'stderr')
        while selector.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise NetworkObservationError('timeout')
            events = selector.select(remaining)
            if not events:
                raise NetworkObservationError('timeout')
            for key, _ in events:
                chunk = os.read(key.fileobj.fileno(), 8192)
                if not chunk:
                    selector.unregister(key.fileobj)
                    continue
                if key.data == 'stdout':
                    if len(output) + len(chunk) > MAX_DUMP_BYTES:
                        raise NetworkObservationError('output-limit')
                    output.extend(chunk)
                else:
                    stderr_bytes += len(chunk)
                    if stderr_bytes > MAX_STDERR_BYTES:
                        raise NetworkObservationError('stderr-limit')
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise NetworkObservationError('timeout')
        if process.wait(timeout=remaining) != 0:
            raise NetworkObservationError('command-failed')
        try:
            value = output.decode('utf-8', 'strict')
        except UnicodeError:
            raise NetworkObservationError('invalid-encoding') from None
        return parse_network_dump(value)
    except subprocess.TimeoutExpired:
        raise NetworkObservationError('timeout') from None
    except (OSError, ValueError):
        raise NetworkObservationError('command-failed') from None
    finally:
        selector.close()
        if process is not None:
            if process.poll() is None:
                try:
                    process.kill()
                    process.wait(timeout=1)
                except (OSError, subprocess.TimeoutExpired):
                    # Cleanup cannot replace the fixed sanitized failure above.
                    pass
            process.stdout.close()
            process.stderr.close()
