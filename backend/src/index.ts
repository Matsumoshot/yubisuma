import { createGameServer } from './socket/server.js'

const port = Number(process.env.PORT ?? 3000)
const server = createGameServer({ clientOrigin: process.env.CLIENT_ORIGIN })
server.http.listen(port, () => {
    console.log(`指スマサーバーをポート${port}で起動しました。`)
})
