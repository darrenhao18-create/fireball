# 鴉隱

對著鏡頭彈一下手指，身體碎成烏鴉飛走，畫面只剩背景；再彈一下就飛回來。
純網頁、不用編譯，電腦和手機瀏覽器都能開，也能安裝成 App。影像只在自己的裝置上處理。

## 執行

需要 Python 3：

```
python serve.py
```

會自動開啟 http://localhost:8000 ，按「開啟攝影機」並允許權限。

## 使用

1. **先擷取空背景（建議）**：按「擷取空背景」，5 秒內離開畫面。沒做這步也能用，但身後沒看過的地方只能用周圍顏色模糊補上。
2. 手舉到鏡頭前，拇指和中指捏住，左上角顯示「準備好了，彈！」時彈下去。
3. 再彈一次就回來。也可以按空白鍵或畫面上的按鈕。

攝影機要固定不動；移動過就重新擷取背景。誤觸或沒反應時，到「設定」調整彈指靈敏度。

## 安裝成 App、手機使用

攝影機只能在 `https` 或 `localhost` 使用，所以手機要先把專案放到 https 網站，例如 GitHub Pages
（Settings → Pages → Deploy from a branch，選擇分支與 `/ (root)`）。

- 電腦 Chrome / Edge：網址列右側的安裝圖示
- Android Chrome：選單 → 加到主畫面
- iPhone Safari：分享 → 加入主畫面

## 用在 Teams、Meet、Zoom

1. 用 OBS 新增「視窗擷取」，選這個網頁的視窗。滑鼠停 3.5 秒後按鈕會自動隱藏。
2. OBS 按「啟動虛擬攝影機」，會議軟體的攝影機選「OBS Virtual Camera」。

網頁視窗要保持顯示，縮到最小時瀏覽器會暫停畫面。

## 運作方式

| 檔案 | 做什麼 |
| --- | --- |
| `src/vision.js` | MediaPipe：21 個手部關節點、人像去背 |
| `src/gesture.js` | 判斷彈指：拇指與中指捏住後，中指快速打進掌心 |
| `src/flock.js` | 烏鴉與羽毛的飛行路徑；時間倒著跑就是「飛回來」 |
| `src/meshes.js` | 用程式產生的烏鴉、羽毛 3D 模型 |
| `src/renderer.js` | WebGL2：背景記憶、身體碎裂、紅閃、調色、翅膀殘影 |
| `src/sound.js` | 合成的振翅與鴉叫聲 |
| `src/main.js` | 狀態流程與介面 |

測試彈指判斷：`npm test`

`vendor/` 內是 Google MediaPipe Tasks Vision 1.5.0（Apache-2.0）與它的官方模型。
