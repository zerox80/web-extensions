import type { MatrixClient, MatrixError } from 'matrix-js-sdk'
import type { UIAuthCallback } from 'matrix-js-sdk/lib/interactive-auth'

/**
 * Sets up the encryption of Matrix in this browser without asking the user anything.
 *
 * Matrix protects the keys of a user with a "recovery key" that the user normally has to keep and
 * type into every new browser. Here that key comes from the chat bridge, the same one for every
 * browser of the user, so the first browser creates the keys and every further one unlocks them
 * silently and is trusted at once.
 *
 * @param key the recovery key of the user
 * @param allowNewKeys asks the chat bridge to let this user replace their keys, for the case that
 *   the existing ones cannot be opened. Gives the password of the chat account, which the Matrix
 *   server wants to see for that; the user never does.
 */
export async function setUpEncryption(
  client: MatrixClient,
  key: Uint8Array<ArrayBuffer>,
  allowNewKeys: () => Promise<{ password?: string }>
) {
  const crypto = client.getCrypto()
  if (!crypto) {
    throw new Error('encryption is not available')
  }
  const storage = client.secretStorage
  // Uploads the new keys of the account. When the account has other keys already, the Matrix
  // server wants its password to replace them. That happens only when the existing keys cannot
  // be opened with our key, so nothing is lost by replacing them.
  const upload: UIAuthCallback<void> = async (makeRequest) => {
    try {
      await makeRequest(null)
    } catch (error) {
      const session = (error as MatrixError).data?.session
      if ((error as MatrixError).httpStatus !== 401 || !session) {
        throw error
      }
      const { password } = await allowNewKeys()
      if (!password) {
        throw error
      }
      await makeRequest({
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: client.getSafeUserId() },
        password,
        session
      })
    }
  }

  const keyId = await storage.getDefaultKeyId()
  const keyInfo = keyId ? (await storage.getKey(keyId))?.[1] : undefined
  const keyFits = keyInfo ? await storage.checkKey(key, keyInfo) : false
  const hasKeys = await crypto.userHasCrossSigningKeys(undefined, true)

  // Keys exist but our key does not open them, for example after an interrupted first start.
  // Nothing in this browser can read them either, so the account gets new ones.
  const startOver = hasKeys && !keyFits && !(await crypto.isCrossSigningReady())

  await crypto.bootstrapCrossSigning({
    authUploadDeviceSigningKeys: upload,
    setupNewCrossSigning: startOver
  })
  await crypto.bootstrapSecretStorage({
    createSecretStorageKey: () => Promise.resolve({ privateKey: key }),
    setupNewSecretStorage: !keyFits,
    setupNewKeyBackup: !keyFits || !(await crypto.getKeyBackupInfo())
  })

  // the backup lets every browser of the user read the older messages
  if (!(await crypto.getSessionBackupPrivateKey())) {
    try {
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage()
    } catch {
      await crypto.resetKeyBackup()
    }
  }
  await crypto.checkKeyBackupAndEnable()

  // A sealed mailbox on the server takes the keys of messages that arrive while none of the user's
  // browsers is open, and the keys a browser could not save before it was closed. This browser
  // empties the mailbox of the last one and leaves a new one.
  try {
    if (await crypto.isDehydrationSupported()) {
      await crypto.startDehydration()
    }
  } catch (error) {
    console.warn('chat: the key mailbox is not available', error)
  }
}

export function decodeKey(base64: string) {
  const binary = atob(base64)
  const key = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) {
    key[i] = binary.charCodeAt(i)
  }
  return key
}
