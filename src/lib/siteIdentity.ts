import { readFileSync } from 'node:fs';
import path from 'node:path';
import staticHeaderSettings from '../content/settings/header.json';
import { validateHeaderSettings } from './content-schema';

const settingsFile = 'src/content/settings/header.json';

export function siteIdentity(): { name: string; role?: string } {
  const settings = validateHeaderSettings(
    import.meta.env.DEV
      ? JSON.parse(readFileSync(path.join(process.cwd(), settingsFile), 'utf8'))
      : staticHeaderSettings,
    settingsFile,
  ) as { siteTitle: string; siteRole?: string };
  return { name: settings.siteTitle, role: settings.siteRole };
}
