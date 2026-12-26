import { Linking } from 'react-native';
import { normalizePhoneNumber } from '../data/contact-review.ts';

// This is only an OS dialer handoff, not a WhatsApp/provider call or a general
// device-service capability. Business callers must re-read the scoped contact.
export async function openPhoneDialer(phoneNumber: string): Promise<void> {
  await Linking.openURL(`tel:${normalizePhoneNumber(phoneNumber)}`);
}
