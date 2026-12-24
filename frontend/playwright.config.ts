import { defineConfig } from '@playwright/test'
export default defineConfig({
    testMatch: '**/battle.e2e.ts',
    timeout: 90000,
    use: {
        baseURL: 'http://localhost:5173',
        launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    },
    webServer: [
        { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true },
        {
            command: 'npm --prefix ../backend run build && npm --prefix ../backend start',
            port: 3000,
            reuseExistingServer: true,
        },
    ],
})
