import { devices, expect, test, webkit, type Page } from '@playwright/test'

test.describe.configure({ mode: 'parallel' })

const button = (page: Page, name: string) => page.getByRole('button', { name })
const start = (page: Page) => button(page, 'ゲーム開始')
const confirmed = (page: Page) => page.getByText('確定済み · 他の人を待っています')

async function enter(page: Page, name: string, code?: string) {
    await page.goto('/')
    await page.getByLabel('プレイヤー名').fill(name)
    if (code) await page.getByLabel('招待コード').fill(code)
    await button(page, code ? 'ルームに参加' : 'ルームを作成').click()
}

async function duel(host: Page, guest: Page) {
    await enter(host, '空')
    await enter(guest, '海', await host.locator('code').innerText())
    await start(host).click()
    await Promise.all([host, guest].map((p) => expect(p.getByText('第1ターン')).toBeVisible()))
}

async function choose(page: Page, thumbs: number, prediction: number) {
    await button(page, thumbs + '本').click()
    const select = page.getByRole('combobox')
    if (await select.count()) await select.selectOption(String(prediction))
    await button(page, '選択を確定').click()
}

test('復帰の成功応答を一度失っても同じ席・確定済みの選択を取り戻す', async ({ page, browser }) => {
    const guest = await browser.newPage()
    await duel(page, guest)
    await choose(guest, 2, 3)
    await expect(confirmed(guest)).toBeVisible()
    await guest.goto('about:blank')
    await expect(page.getByText(/一時停止中/)).toBeVisible({ timeout: 35000 })

    // ロングポーリングに固定し、復帰が成立した後の個別応答だけを落とす。
    let target = ''
    let dropped = false
    await guest.route('**/socket.io/?*', async (route) => {
        const request = route.request()
        if (request.method() === 'POST') {
            const match = request.postData()?.match(/42(\d+)\["session:resume"/)
            if (match && !dropped) target = '43' + match[1] + '['
            return route.continue()
        }
        if (request.method() !== 'GET' || dropped) return route.continue()
        const response = await route.fetch()
        const body = (await response.text())
            .replace('"upgrades":["websocket"]', '"upgrades":[]')
            .split('\x1e')
            .map((packet) => {
                if (!target || !packet.startsWith(target)) return packet
                dropped = true
                return '6' // Engine.IO の noop
            })
            .join('\x1e')
        await route.fulfill({ response, body })
    })
    await guest.goto('/')
    await expect.poll(() => dropped, { timeout: 10000 }).toBe(true)
    await expect(confirmed(guest)).toBeVisible({ timeout: 18000 })
    await expect(page.getByText(/一時停止中/)).toHaveCount(0)
    await choose(page, 1, 3)
    await expect(guest.getByRole('status')).toContainText('予想は正解')
    await guest.close()
})

test('満員と途中参加を拒否し、6人の同時確定と上限12本の結果が全員で一致する', async ({
    browser,
    page,
}) => {
    const players = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
            browser.newPage({
                viewport: { width: i === 0 ? 320 : 390, height: 800 },
                hasTouch: true,
            }),
        ),
    )
    const host = players[0]
    await enter(host, 'そら')
    const code = await host.locator('code').innerText()
    await Promise.all(players.slice(1).map((p, i) => enter(p, '友達' + i, code)))
    await expect(host.getByText('参加者', { exact: false })).toContainText('6 / 6')
    await enter(page, 'なな', code)
    await expect(page.getByRole('alert')).toContainText('満員')
    await start(host).tap()
    for (const p of players) {
        await expect(p.getByText('第1ターン')).toBeVisible()
        await expect(p.getByText(/（自分）/)).toHaveCount(1)
        await expect(p.getByText('宣言者')).toHaveCount(1)
        expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
            true,
        )
    }
    await button(page, 'ルームに参加').click()
    await expect(page.getByRole('alert')).toContainText('待機中')
    await Promise.all(players.map((p) => choose(p, 2, 12)))
    await Promise.all(
        players.map(async (p) => {
            const result = p.getByRole('status')
            await expect(result).toContainText('予想 12 本 ／ 合計 12 本')
            await expect(result).toContainText('予想は正解')
            await expect(p.getByText('第2ターン')).toBeVisible({ timeout: 10000 })
            await expect(p.getByText(/残り1/)).toHaveCount(1)
            await expect(p.getByText(/残り2/)).toHaveCount(5)
            await p.close()
        }),
    )
})

test('モバイル2人で不正解、正解、終了後の復帰から再戦まで進める', async ({ browser, baseURL }) => {
    const ios =
        process.env.WITH_WEBKIT === '1'
            ? await webkit.launch({ executablePath: process.env.WEBKIT_PATH })
            : undefined
    const host = await browser.newPage(devices['Pixel 7'])
    try {
        const guest = await (ios ?? browser).newPage({ ...devices['iPhone 15 Pro Max'], baseURL })
        await duel(host, guest)
        for (let turn = 1; turn <= 4; turn++) {
            const players = [host, guest]
            await Promise.all(
                players.map((p) =>
                    expect(p.getByText('第' + turn + 'ターン', { exact: true })).toBeVisible({
                        timeout: 10000,
                    }),
                ),
            )
            await Promise.all(players.map((p) => choose(p, 0, turn === 1 ? 1 : 0)))
            await Promise.all(
                players.map((p) =>
                    expect(p.getByRole('status')).toContainText(
                        turn === 1 ? '予想は不正解' : '予想は正解',
                    ),
                ),
            )
            if (turn === 1) await expect(host.getByText(/残り2/)).toHaveCount(2, { timeout: 10000 })
        }
        const loser = host.getByText(/敗者/)
        await expect(loser).toBeVisible()
        await expect(guest.getByText(/敗者/)).toHaveText(await loser.innerText())
        await guest.goto('about:blank')
        await expect(host.getByText(/一時停止中/)).toBeVisible({ timeout: 35000 })
        await expect(button(host, '再戦する')).toBeDisabled()
        await guest.goto('/')
        await expect(guest.getByText(/敗者/)).toHaveText(await loser.innerText())
        await button(host, '再戦する').tap()
        await expect(guest.getByText('第1ターン')).toBeVisible()
        await expect(guest.getByText(/残り2/)).toHaveCount(2)
        await guest.close()
    } finally {
        await ios?.close()
        await host.close()
    }
})

test('対戦中にホストの復帰期限を過ぎると、勝敗を付けずに残った人がホストになる', async ({
    page,
    browser,
}) => {
    test.setTimeout(130000)
    const guest = await browser.newPage()
    await duel(page, guest)
    await page.goto('about:blank')
    await expect(guest.getByText(/一時停止中/)).toBeVisible({ timeout: 35000 })
    await expect(button(guest, '0本')).toBeDisabled()
    await expect(guest.getByText(/1 \/ 6/)).toBeVisible({ timeout: 70000 })
    await expect(start(guest)).toBeDisabled()
    await expect(guest.getByText(/敗者/)).toHaveCount(0)
    await page.goto('/')
    await expect(page.getByRole('alert')).toContainText('復帰期限')
    expect(await page.evaluate(() => sessionStorage.getItem('yubisuma.session') === null)).toBe(
        true,
    )
    await guest.close()
})

test('端末の通信断とページ凍結から復帰し、確定を二重送信しない', async ({ page, browser }) => {
    const guest = await browser.newPage(devices['Pixel 7'])
    await duel(page, guest)
    await choose(guest, 1, 2)
    await expect(confirmed(guest)).toBeVisible()
    const cdp = await guest.context().newCDPSession(guest)
    await guest.context().setOffline(true)
    await cdp.send('Page.setWebLifecycleState', { state: 'frozen' })
    await expect(page.getByText(/一時停止中/)).toBeVisible({ timeout: 52000 })
    await expect(button(page, '0本')).toBeDisabled()
    await guest.context().setOffline(false)
    await cdp.send('Page.setWebLifecycleState', { state: 'active' })
    await expect(page.getByText(/一時停止中/)).toHaveCount(0, { timeout: 20000 })
    await expect(confirmed(guest)).toBeVisible()
    await expect(guest.getByRole('alert')).toHaveCount(0)
    await choose(page, 1, 2)
    await expect(guest.getByRole('status')).toContainText('予想は正解')
    await guest.close()
})

test('新しい接続が先に届いても元の接続が切れるまで同じ席を操作させない', async ({
    page,
    browser,
}) => {
    const guest = await browser.newPage()
    await duel(page, guest)
    await choose(guest, 1, 1)
    await expect(confirmed(guest)).toBeVisible()
    // 同じタブの保存情報を引き継いだ新しいページで、回線切替時の接続順を再現する。
    const opened = guest.waitForEvent('popup')
    await guest.evaluate(() => {
        window.open('/')
    })
    const next = await opened
    await expect(next.getByRole('alert')).toContainText('前の接続')
    await expect(confirmed(next)).toHaveCount(0)
    await expect(confirmed(guest)).toBeVisible()
    await expect(page.getByText(/一時停止中/)).toHaveCount(0)
    await guest.goto('about:blank')
    await expect(confirmed(next)).toBeVisible({ timeout: 10000 })
    await choose(page, 0, 1)
    await expect(next.getByRole('status')).toContainText('予想は正解')
    await next.close()
    await guest.close()
})

test('同じ名前の4人部屋と5人部屋を並行させ、切断とターン結果を分離する', async ({ browser }) => {
    async function createRoom(count: number) {
        const players = await Promise.all(Array.from({ length: count }, () => browser.newPage()))
        const host = players[0]
        await enter(host, 'そら')
        const code = await host.locator('code').innerText()
        await Promise.all(players.slice(1).map((p, i) => enter(p, '友達' + i, code)))
        await expect(host.getByText('参加者', { exact: false })).toContainText(count + ' / 6')
        await start(host).click()
        await Promise.all(players.map((p) => expect(p.getByText('第1ターン')).toBeVisible()))
        return players
    }
    const [four, five] = await Promise.all([createRoom(4), createRoom(5)])
    await four[1].goto('about:blank')
    await expect(four[0].getByText(/一時停止中/)).toBeVisible({ timeout: 35000 })
    await Promise.all(five.map((p) => choose(p, 1, 5)))
    await Promise.all(five.map((p) => expect(p.getByRole('status')).toContainText('予想は正解')))
    await expect(four[0].getByRole('status')).toHaveCount(0)
    await four[1].goto('/')
    await expect(four[0].getByText(/一時停止中/)).toHaveCount(0, { timeout: 10000 })
    await Promise.all(four.map((p) => choose(p, 1, 0)))
    await Promise.all(four.map((p) => expect(p.getByRole('status')).toContainText('予想は不正解')))
    await expect(five[0].getByText('第2ターン')).toBeVisible({ timeout: 10000 })
    await Promise.all([...four, ...five].map((p) => p.close()))
})

test('招待コードをコピーでき、クリップボードが使えないときは手動操作を案内する', async ({
    page,
}) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await enter(page, '空')
    await button(page, 'コピー').click()
    await expect(button(page, 'コピーしました')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        await page.locator('code').innerText(),
    )
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await button(page, 'コピーしました').click()
    await expect(button(page, '長押し')).toBeVisible()
})
