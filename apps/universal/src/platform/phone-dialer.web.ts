import { normalizePhoneNumber } from '../data/contact-review.ts';

export async function openPhoneDialer(phoneNumber: string): Promise<void> {
  window.location.assign(`tel:${normalizePhoneNumber(phoneNumber)}`);
}
