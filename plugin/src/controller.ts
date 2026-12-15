import { connectBrowserPlugin } from '@exo/plugin-sdk/browser'

/**
 * The controller registers the single left-side-bar panel declared by
 * `contributes.panels`. The panel owns browsing and downloading; there is no
 * file-editor or content-view contribution.
 */
async function main(): Promise<void> {
  const connection = await connectBrowserPlugin()
  if (connection.mode !== 'register') {
    throw new Error('The Poly Haven controller must be mounted in register mode.')
  }

  connection.registration.registerPanel('materials')
  const ack = await connection.registration.complete()

  if (!ack.acceptedPanels.includes('materials')) {
    throw new Error(
      `The shell did not accept the Poly Haven Materials panel. Rejected: ${JSON.stringify(ack.rejected)}`,
    )
  }

  const observation = document.getElementById('observation')
  if (observation) observation.textContent = 'Poly Haven Materials registered.'
  console.info('[polyhaven] registered', {
    panels: ack.acceptedPanels,
    rejected: ack.rejected,
  })
}

main().catch((error) => {
  console.error('[polyhaven] registration failed', error)
  const observation = document.getElementById('observation')
  if (observation) observation.textContent = `Poly Haven Materials failed to register: ${String(error)}`
})
