declare module "*?raw" {
  const content: string;
  export default content;
}

declare module "*?worker&url" {
  const workerUrl: string;
  export default workerUrl;
}
