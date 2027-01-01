import { closeTransports, createRemoteApp } from './remote-app.js'

const PORT = parseInt(process.env.PORT || '3003')
const ISSUER_URL = process.env.MCP_ISSUER_URL || `http://localhost:${PORT}`

createRemoteApp({ issuer: ISSUER_URL, approvalUrl: process.env.MCP_APPROVAL_URL }).listen(PORT, '0.0.0.0', () => {
  console.log(`MCP remote server listening on port ${PORT}`)
  console.log(`Issuer: ${ISSUER_URL}`)
})

process.on('SIGINT', async () => {
  await closeTransports()
  process.exit(0)
})
