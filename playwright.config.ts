import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

const PORT = 4173;

// Normalerweise nutzt Playwright seinen eigenen Browser (npx playwright install).
// Ist stattdessen ein Browser vorgegeben (Variable oder fester Pfad), wird dieser verwendet.
const presetBrowser = process.env.PLAYWRIGHT_CHROMIUM_PATH || '/opt/pw-browsers/chromium';
const executablePath = existsSync(presetBrowser) ? presetBrowser : undefined;

/**
 * Die Tests laufen gegen die gebaute App, ausgeliefert vom Vermittlungsdienst
 * (ein Dienst für App und Verbindungsaufbau, wie im echten Betrieb).
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 150000,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'off',
    // Kein Service Worker in den Tests, damit jeder Lauf den frischen Build lädt
    serviceWorkers: 'block',
    launchOptions: { executablePath },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: {
    // Variablen über env statt in der Befehlszeile, damit es auch unter Windows läuft.
    // Die Google-Kennung ist ein Platzhalter; die Tests stellen Google nach.
    command: 'npm run build && node signaling-server/index.js',
    // Alle Testpersonen kommen von derselben Netzadresse: das Anfragelimit des Postfachs anheben
    env: { PORT: String(PORT), BOX_RATE: '100000', VITE_GOOGLE_CLIENT_ID: 'e2e-test.apps.googleusercontent.com', VITE_MICROSOFT_CLIENT_ID: '00000000-0000-4000-8000-00000000e2e0' },
    url: `http://localhost:${PORT}/healthz`,
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
  },
});
