import Link from 'next/link';
import './auth-pages.css';

/** ProPulse lockup for the account pages; links home like the login page. */
export function AuthBrand() {
  return (
    <Link
      href="/"
      className="auth-brand"
      aria-label="ProPulse Business OS home"
    >
      <span className="auth-brand-mark" aria-hidden="true">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 10.5 12 3l9 7.5M5 9v12h14V9M9 21v-8h6v8" />
        </svg>
      </span>
      <span>
        <strong>ProPulse</strong>
        <small>Business OS</small>
      </span>
    </Link>
  );
}
