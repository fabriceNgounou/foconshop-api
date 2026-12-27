import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : entry.name.endsWith('.controller.ts')
        ? [join(dir, entry.name)]
        : [],
  );

// @Roles sans RolesGuard ne protège rien : la route s'ouvre à tout compte.
it.each(
  files(join(__dirname, '..')).filter((file) =>
    readFileSync(file, 'utf8').includes('@Roles('),
  ),
)('%s vérifie le rôle', (file) => {
  const guards = readFileSync(file, 'utf8').match(/^\s*@UseGuards\(.*$/gm);
  expect(guards?.length).toBeGreaterThan(0);
  guards?.forEach((guard) => expect(guard).toContain('RolesGuard'));
});
