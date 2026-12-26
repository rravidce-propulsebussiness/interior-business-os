/** A foreground boundary, not a persisted session or permission grant. Any
 * lifecycle event invalidates the captured admission, including resume. */
export type AdmissionLifecycle = Readonly<{
  isForeground(): boolean;
  subscribe(listener: () => void): () => void;
}>;
