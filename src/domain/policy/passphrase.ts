import { BACKUP_PASSPHRASE_WORDS } from '../schemas/backup.schema'

/**
 * A backup's passphrase as it is used: lower case, one space between words, whatever spaces,
 * commas, dashes or line breaks it was typed or pasted with.
 */
export function normalisePassphrase(text: string): string {
  return text
    .toLowerCase()
    .split(/[\s,.;:_-]+/)
    .filter(Boolean)
    .join(' ')
}

/** Whether `text` has as many words as a backup's passphrase, counted as it will be used. */
export function hasPassphraseWords(text: string): boolean {
  const words = normalisePassphrase(text)
  return words !== '' && words.split(' ').length === BACKUP_PASSPHRASE_WORDS
}
