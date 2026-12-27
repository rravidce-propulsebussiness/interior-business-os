// Metro selects the platform adapter. Unsupported runtimes must fail closed.
export async function openPhoneDialer(phoneNumber: string): Promise<void> {
  void phoneNumber;
  throw new Error('No supported phone dialer is available in this runtime');
}
