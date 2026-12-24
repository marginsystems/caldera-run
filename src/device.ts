/** Phones and tablets get their own smaller pictures and render targets. `?phone=1` and `?phone=0` force either. */
export function usesPhoneFiles(search: string, coarse: boolean): boolean {
  const forced = new URLSearchParams(search).get('phone');
  return forced === '1' || (coarse && forced !== '0');
}
