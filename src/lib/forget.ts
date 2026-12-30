import { forgetTracks } from './cloud'
import { forgetPictures } from './notes'
import { forgetNumbers } from './othersNumbers'

/**
 * What this device kept of the account and of the crew, not to ask for it twice: gone with the rider who
 * signs out. The sessions imported here stay.
 */
export async function forgetAccount(): Promise<void> {
  await Promise.all([forgetTracks(), forgetNumbers(), forgetPictures()])
}
