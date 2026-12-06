# The Tile River renderer hook

In the game window, read `window.tileRiver.getBoard()` or listen for `tileriver:board` on `window`. The event's `detail` is the same read-only snapshot returned by `getBoard()`. It fires when the initial board is ready and when the snapshot changes; loaders attaching later can read the current snapshot first.

The snapshot is `{ size, level, high, cells, inset }`: `level` is zero-based, `high` is the tide state, and `cells` is in row-major order starting at the top left. Each cell is `{ type, rotation, face, wet, wetLanes }`. Rotation is clockwise in quarter turns; `face` is 0 for straight or 1 for bend on a two-face tile. `wet` means at least one channel is wet; `wetLanes` contains the zero-based channel indices in the order returned by `channels()` in `board.js`.

Once the renderer has tiles ready, call `window.tileRiver.setCanvasBoard(true, { margin: 0.5 })` to show the 67.js canvas in place of the SVG art. The optional `margin` is a nonnegative fraction of a tile's width on each side of the grid. It defaults to `0.5`; pass `0` for an exact fit. The grid buttons and their labels remain interactive. Call `setCanvasBoard(false)` to restore the default SVG board if assets are unavailable. Tile centers in the scene are spaced 1.16 units apart; rows run from positive to negative Y.

In canvas mode, `inset` is the grid rectangle `{ left, top, width, height }` in CSS pixels relative to the top left of the canvas. Changes to the inset (including from resizing or a new margin) also emit `tileriver:board`. In SVG mode, `inset` is `null`.
