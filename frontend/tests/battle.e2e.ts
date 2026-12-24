import { test, expect, type Page } from '@playwright/test'
const button = (page: Page, name: string) => page.getByRole('button', { name })
async function open(page: Page, name: string) {
    await page.goto('/')
    await page.getByLabel('プレイヤー名').fill(name)
}
async function capture(page: Page, name: string) {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (process.env.SHOTS)
        await page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true })
}
test('入室エラーと退出', async ({ page }) => {
    await open(page, 'モモ')
    await page.getByLabel('招待コード').fill('abc')
    await button(page, '参加').click()
    await expect(page.getByRole('alert')).toContainText('6文字')
    await button(page, '作成').click()
    await expect(button(page, 'ゲーム開始')).toBeDisabled()
    await button(page, '退出').click()
    await expect(button(page, '作成')).toBeVisible()
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0)
})

test('3人で対戦、復帰、観戦、再戦', async ({ browser }) => {
    const pages = await Promise.all(
        [360, 390, 1024].map((width) => browser.newPage({ viewport: { width, height: 800 } })),
    )
    const [host, guest, third] = pages
    await open(host, 'そら')
    await capture(host, 'home')
    await button(host, '作成').click()
    const code = await host.locator('code').innerText()
    for (const p of [guest, third]) {
        await open(p, p === guest ? 'あお' : 'はる')
        await p.getByLabel('招待コード').fill(code.toLowerCase())
        await button(p, '参加').click()
        await expect(p.getByText('ホストの開始', { exact: false })).toBeVisible()
        await expect(button(p, 'ゲーム開始')).toHaveCount(0)
    }
    await expect(host.getByText(/3 \/ 6/)).toBeVisible()
    await capture(host, 'room')
    await button(host, 'ゲーム開始').click()
    const declared = new Set<Page>()
    for (let turn = 1; turn <= 5; turn++) {
        let declarations = 0
        for (const p of pages) {
            await expect(
                p.getByRole('heading', { name: '第' + turn + 'ターン', exact: true }),
            ).toBeVisible({ timeout: 10000 })
            if (await p.getByText(/観戦中/).count()) {
                await expect(button(p, '確定')).toHaveCount(0)
                continue
            }
            const declarer = await p
                .locator('strong')
                .filter({ hasText: /自分.*宣言者/ })
                .count()
            await expect(p.locator('select')).toHaveCount(declarer)
            await expect(p.locator('.choices button')).toHaveCount(declared.has(p) ? 2 : 3)
            await button(p, '0本').click()
            if (declarer) {
                declarations++
                declared.add(p)
                await expect(p.locator('option')).toHaveCount(9 - turn)
                await p.locator('select').selectOption('0')
            }
            if (turn === 1 && p === host) await capture(p, 'battle')
            await button(p, '選択を確定').click()
            if (turn === 1 && p === host) {
                await expect(p.getByText(/確定済み ·/)).toBeVisible()
                await expect(button(p, '選択を確定')).toHaveCount(0)
                await expect(guest.getByText(/確定済み/)).toBeVisible()
                await p.goto('about:blank')
                await expect(guest.getByText(/一時停止中/)).toBeVisible({ timeout: 35000 })
                await expect(button(guest, '0本')).toBeDisabled()
                await p.goto('/')
                await expect(p.getByText('● 接続中')).toBeVisible({ timeout: 10000 })
                await p.reload()
                await expect(p.getByText(/確定済み ·/)).toBeVisible()
            }
        }
        expect(declarations).toBe(1)
        for (const p of pages) await expect(p.getByRole('status')).toContainText('予想は正解')
        if (turn === 4) await capture(host, 'result')
    }
    await expect(guest.getByText(/再戦を待って/)).toBeVisible()
    await expect(host.getByText(/敗者/)).toBeVisible()
    await capture(host, 'finish')
    await button(host, '再戦する').click()
    for (const p of pages) {
        await expect(p.getByText('第1ターン')).toBeVisible()
        await expect(button(p, '選択を確定')).toBeDisabled()
        await expect(p.locator('.choices button')).toHaveCount(3)
        await p.close()
    }
})
