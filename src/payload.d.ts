declare module 'virtual:payload' {
  type Part = { path: string; bytes: number };
  /** `late` files stream in after play starts, straight from their URL. */
  type Payload = Array<{ url: string; bytes: number; late?: boolean } & ({ path: string } | { models: Part[] })>;
  const payload: { computer: Payload; phone: Payload };
  export default payload;
}
declare module '*.bin?url&inline' {
  const uri: string;
  export default uri;
}
