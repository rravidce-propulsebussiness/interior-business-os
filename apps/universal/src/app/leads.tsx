import { Redirect } from 'expo-router';

// Early fixture URLs now share the same scoped workspace as every module.
export default function LeadsRedirect() {
  return <Redirect href="/modules/leads" />;
}
