/** Invitation code from an `?invite=` link, if the page was opened from one. */
export function inviteFromUrl(): string {
  return new URLSearchParams(window.location.search).get('invite') ?? ''
}
