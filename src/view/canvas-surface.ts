/** 表示サイズと画面密度に合わせて解像度を保つCanvas */
export class CanvasSurface {
  readonly context: CanvasRenderingContext2D;
  readonly #canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    const context: CanvasRenderingContext2D | null = canvas.getContext('2d');
    if (context === null) {
      throw new Error('2D canvas is not available');
    }
    this.#canvas = canvas;
    this.context = context;
  }

  get width(): number {
    return this.#canvas.clientWidth;
  }

  get height(): number {
    return this.#canvas.clientHeight;
  }

  /** 解像度を合わせて全体を消す。以後はCSSピクセルの座標で描ける */
  beginFrame(): void {
    const ratio: number = window.devicePixelRatio;
    const pixelWidth: number = Math.round(this.width * ratio);
    const pixelHeight: number = Math.round(this.height * ratio);
    if (this.#canvas.width !== pixelWidth || this.#canvas.height !== pixelHeight) {
      this.#canvas.width = pixelWidth;
      this.#canvas.height = pixelHeight;
    }
    this.context.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.context.clearRect(0, 0, this.width, this.height);
  }
}
