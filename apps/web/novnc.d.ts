declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(target: HTMLElement, url: string)
    scaleViewport: boolean
    viewOnly: boolean
    sendKey(keysym: number, code?: string, down?: boolean): void
    disconnect(): void
  }
}
