import type { KnipConfig } from 'knip'

const config: KnipConfig = {
  // Сканер переводов читает static-keys.ts напрямую, без импорта.
  ignore: ['src/components/ui/**', 'src/i18n/static-keys.ts'],
}

export default config
