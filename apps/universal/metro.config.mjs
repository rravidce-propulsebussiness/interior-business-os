import { getDefaultConfig } from 'expo/metro-config';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

export default getDefaultConfig(dirname(fileURLToPath(import.meta.url)));
