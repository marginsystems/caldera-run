declare module 'virtual:payload' {
  type Part = { path: string; bytes: number };
  const files: Array<{ url: string; bytes: number } & ({ path: string } | { models: Part[] })>;
  export default files;
}
