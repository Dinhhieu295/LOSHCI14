# LifeOS

LifeOS giúp sinh viên quản lý lịch học, bài tập, kỳ thi, dự án và việc cá nhân. Trang **Tổng quan** gom các hạn sắp tới. **Trợ lý** nhận câu tiếng Việt, trả lời câu hỏi đơn giản hoặc mở đề xuất để người dùng chỉnh và xác nhận. Bot Telegram dùng cùng dữ liệu để xem lịch, thêm mục và đổi hạn.

[Mở web LifeOS](https://loshci14.onrender.com/) · [Chạy trên máy](#chạy-trên-máy) · [Trợ lý AI](#trợ-lý-ai) · [Telegram](#telegram) · [Kiểm thử](#kiểm-thử) · [Triển khai Render](#triển-khai-render)

## LifeOS làm được gì?

| Khu vực | Chức năng |
| --- | --- |
| **Tổng quan** | Xem hạn nộp, hạn task và lịch thi theo thời điểm. Bấm vào một mục để mở bản ghi tương ứng. |
| **Học tập** | Quản lý môn, ca học, bài tập, kỳ thi, ghi chú, tài liệu, đầu điểm và nhật ký tự học. |
| **Dự án** | Quản lý task, hạn, thời lượng ước tính, phụ thuộc giữa các task và tài liệu. |
| **Công việc** | Quản lý việc cá nhân và lịch đi làm lặp hằng tuần, có thể có nhiều buổi mỗi tuần. |
| **Lịch trình** | Xem lịch học, ca làm, kỳ thi và các phiên làm việc. Xếp tay từ hàng đợi hoặc xem trước lịch do backend đề xuất. |
| **Trợ lý và Telegram** | Dùng chat chung trên web. Xem lịch, nhận nhắc việc, thêm mục và đổi hạn từ Telegram theo các lệnh được hỗ trợ. |

### Hàng đợi và quy tắc xếp lịch

- **Hạn** là ngày cần hoàn thành. **Thời lượng ước tính** là tổng thời gian để làm việc. **Phiên làm việc** là một khoảng giờ được đặt trên lịch. Trong việc cá nhân, ngày dự kiến được dùng làm hạn.
- Bộ xếp lịch tính thời gian còn thiếu từ các phiên đã xếp. Việc dài có thể được chia ra nhiều ngày dựa trên hạn, phụ thuộc, giờ rảnh, giờ ngủ, thời gian nghỉ và tổng thời lượng mỗi ngày. Khi kéo dài một phiên đã lưu, backend cân đối các phiên tương lai của cùng công việc, bắt đầu từ phiên xa nhất có thể điều chỉnh.
- Lịch học, ca làm, sự kiện cố định và giờ thi được ưu tiên. Nếu trùng với phiên linh hoạt, phiên đó được đưa về hàng đợi và công việc vẫn còn. Nếu hai lịch cố định trùng nhau, backend báo lịch xung đột để người dùng chọn khung giờ khác. Kỳ thi chỉ có ngày vẫn xuất hiện trên lịch và để trống giờ.

## Chạy trên máy

### Chạy nhanh bằng Docker

Cài Docker và Docker Compose, mở Docker Desktop nếu dùng Windows, rồi chạy từ terminal.

```sh
git clone --branch main https://github.com/Dinhhieu295/LOSHCI14.git
cd LOSHCI14
docker compose up --build -d
docker compose ps
```

Mở web sau khi backend báo `healthy`, rồi đăng ký tài khoản. Compose khởi động PostgreSQL, chạy migration và phục vụ giao diện qua Nginx. [Mở web cục bộ](http://localhost:5173/) · [Kiểm tra API cục bộ](http://localhost:4000/health) · [Cấu hình Docker Compose](docker-compose.yml)

```sh
docker compose logs --tail=100 api db frontend
docker compose stop
```

### Chạy để sửa code

Cần Node.js 22 trở lên, npm và PostgreSQL. Các lệnh dưới đây dùng PowerShell. Từ thư mục gốc, khởi động riêng cơ sở dữ liệu bằng `docker compose up -d --wait db`. Nếu đã có PostgreSQL, đặt `DATABASE_URL` của cơ sở dữ liệu đó trong `backend/.env`.

**Terminal 1 — backend**

```powershell
cd backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run db:migrate
npm run dev
```

**Terminal 2 — frontend**, mở từ thư mục gốc.

```powershell
cd frontend
npm ci
npm run dev
```

Vite phục vụ web mặc định ở cổng `5173` và chuyển tiếp `/api` và `/health` đến `127.0.0.1:4000`. Kiểm tra backend bằng `Invoke-RestMethod http://localhost:4000/health`. Khi kết nối PostgreSQL hoạt động, phản hồi có `status: ok` và `database: postgres`.

### Biến môi trường

Chép cấu hình cục bộ từ các tệp mẫu. Giữ chuỗi kết nối, khóa AI và token Telegram trong môi trường backend hoặc **Environment** trên Render. Biến bắt đầu bằng `VITE_` được dùng ở frontend. [Mẫu backend](backend/.env.example) · [Mẫu frontend](frontend/.env.example)

| Biến | Dùng khi nào |
| --- | --- |
| `DATABASE_URL` | Kết nối PostgreSQL cho backend và migration. |
| `HOST`, `PORT`, `CORS_ORIGIN`, `SESSION_TTL_DAYS` | Địa chỉ lắng nghe, origin được phép và thời hạn phiên đăng nhập. |
| `VITE_API_PROXY` | Đổi đích proxy Vite bằng biến môi trường của tiến trình `npm run dev`. |
| `VITE_API_URL` | Origin mà frontend gọi ở bản build. Dùng origin web khi có proxy cùng domain, hoặc origin backend nếu gọi trực tiếp. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Cấu hình OpenAI mặc định cho backend. |
| `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_API_KEY` | Endpoint, model và khóa truy cập nếu endpoint Ollama yêu cầu. |
| `ASSISTANT_SETTINGS_KEY` | Khóa backend tối thiểu 32 ký tự để mã hóa API key do người dùng lưu. Giữ cùng giá trị qua các lần triển khai dùng chung cơ sở dữ liệu. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_POLLING`, `TELEGRAM_BOT_USERNAME`, `PUBLIC_APP_URL` | Cấu hình bot, chế độ nhận tin và địa chỉ web để bot tạo liên kết. Xem phần Telegram. |

## Luồng ứng dụng và dữ liệu

```mermaid
flowchart LR
    Web["Web React"] <-->|"HTTP và JSON"| API["Express API"]
    Telegram["Telegram Bot API"] <-->|"Webhook hoặc polling"| Bot["Dịch vụ Telegram"]
    API --> Bot
    API --> Assistant["Trợ lý LifeOS"]
    Bot --> Assistant
    Assistant <-->|"Khi cần hiểu yêu cầu hoặc đọc tệp"| Model["Nhà cung cấp AI"]
    API --> Services["Nghiệp vụ và xếp lịch"]
    Bot --> Services
    Assistant -->|"Áp dụng đề xuất"| Services
    Services --> Repo["Repository Kysely"]
    Repo --> DB[("PostgreSQL")]
```

1. Sau khi đăng nhập, web gửi token phiên cùng các yêu cầu API. Backend xác định tài khoản từ phiên rồi giới hạn truy vấn vào dữ liệu của tài khoản đó.
2. Route kiểm tra đầu vào và gọi nghiệp vụ tương ứng. Thao tác trên web, Trợ lý và Telegram dùng chung các quy tắc lưu dữ liệu. Các thay đổi về lịch cố định và phiên bị đưa về hàng đợi được xử lý trong cùng giao dịch.
3. PostgreSQL lưu dữ liệu học tập, dự án, công việc, lịch, tệp đính kèm, lịch sử chat và liên kết Telegram. Docker giữ dữ liệu trong volume `lifeos-postgres-data`. Bản Render dùng cơ sở dữ liệu theo `DATABASE_URL`. Các tệp `.json` trong repo phục vụ mã nguồn và cấu hình.

| Muốn đọc phần nào? | Vị trí trong mã nguồn |
| --- | --- |
| Điều hướng, giao diện và gọi API | [App.tsx](frontend/src/App.tsx) · [api.ts](frontend/src/api.ts) · [README frontend](frontend/README.md) |
| Route, đăng nhập và dữ liệu | [routes](backend/src/routes) · [application](backend/src/application) · [repositories](backend/src/infrastructure/repositories) · [migrations](backend/src/database/migrations) · [README backend](backend/README.md) |
| Xếp lịch và hàng đợi | [TimetablePage.tsx](frontend/src/TimetablePage.tsx) · [Bộ xếp lịch](backend/src/application/services/calendar-planner.ts) · [Kiểm tra xung đột khi lưu](backend/src/infrastructure/repositories/task-calendar-repository.ts) |
| Chat, đề xuất và gọi model | [LifeOsAssistant.tsx](frontend/src/LifeOsAssistant.tsx) · [Router Trợ lý](backend/src/assistant/router.ts) · [Thao tác được phép](backend/src/assistant/actions.ts) · [Nhà cung cấp AI](backend/src/assistant/provider.ts) |
| Liên kết bot, nhận lệnh và gửi thông báo | [Route Telegram](backend/src/routes/telegram.ts) · [Dịch vụ Telegram](backend/src/telegram/service.ts) |

## Trợ lý AI

**Chat chung** dùng một lịch sử khi di chuyển giữa các trang. Khi đang mở chi tiết một môn hoặc dự án, Trợ lý có thể dùng ngữ cảnh đó để hiểu “môn này” hoặc “dự án này”.

1. Web gửi câu tiếng Việt, múi giờ và ngữ cảnh hiện tại tới `POST /api/assistant/chat`.
2. Backend xử lý những mẫu câu đã nhận diện, chẳng hạn thêm môn, thêm lịch thi hoặc đổi hạn. Những yêu cầu cần phân tích thêm được chuyển tới model cùng danh sách công cụ LifeOS được phép gọi.
3. Câu hỏi tra cứu như “Liệt kê bài tập sắp đến hạn” có thể trả lời ngay. Yêu cầu ghi dữ liệu, chẳng hạn “Đổi hạn bài tập Deploy web của môn HCI901 sang ngày mai lúc 9h tối”, mở thẻ đề xuất. Người dùng có thể sửa các ô trực tiếp, bổ sung phần còn thiếu rồi bấm **Áp dụng** hoặc **Bỏ qua**.
4. Backend xác thực lại khi áp dụng. Đề xuất web gắn với phiên đăng nhập, được giữ tối đa 10 phút trong bộ nhớ tiến trình. Lịch sử chat được lưu trong PostgreSQL.

API trả `reply` cho nội dung chat và `changes` cho các đề xuất. Giao diện dùng `PATCH /api/assistant/changes/:id` để sửa thẻ, `POST /api/assistant/changes/:id/apply` để áp dụng và `DELETE /api/assistant/changes/:id` để bỏ qua. [Route Trợ lý](backend/src/assistant/router.ts)

### Chọn nhà cung cấp

Mở **Cài đặt → Trợ lý AI** để chọn OpenAI, Google Gemini, GroqCloud hoặc Ollama. Kết nối riêng của tài khoản được ưu tiên. Với cấu hình mặc định của backend, `OPENAI_API_KEY` chọn OpenAI. Nếu chỉ cấu hình `OLLAMA_URL`, backend dùng Ollama. Khả năng đọc tệp và xử lý các câu phức tạp phụ thuộc vào kết nối và model.

### Chạy Ollama trên máy

Chạy `ollama serve` trong một terminal nếu Ollama chưa chạy. Dùng terminal khác chạy `ollama pull qwen3.5:2b-q4_K_M`. Sau đó đặt cấu hình dưới đây trong `backend/.env` và khởi động lại backend. [Model Qwen dùng cho LifeOS](https://ollama.com/library/qwen3.5:2b-q4_K_M)

```dotenv
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3.5:2b-q4_K_M
```

Nếu API chạy trong Docker Desktop, dùng `OLLAMA_URL=http://host.docker.internal:11434` trong môi trường Docker Compose khi container truy cập được Ollama qua địa chỉ đó. Tạo lại container bằng `docker compose up -d api`. Nếu Ollama chỉ nhận được kết nối từ máy chủ, dùng cách chạy backend bằng npm ở trên để kết nối qua `127.0.0.1`. [Cách Docker Desktop kết nối tới máy chủ](https://docs.docker.com/desktop/features/networking/networking-how-tos/#connect-a-container-to-a-service-on-the-host)

### Dùng Ollama trên laptop cho web Render

1. Chạy Ollama trên `127.0.0.1:11434`. Đặt `OLLAMA_MODEL` và một `OLLAMA_API_KEY` tối thiểu 32 ký tự trong tệp cấu hình riêng của gateway, ngoài Git.
2. Từ thư mục `backend`, chạy `node --env-file=ollama-gateway.env scripts/ollama-gateway.mjs`, thay `ollama-gateway.env` bằng đường dẫn tới tệp của bạn. Gateway mặc định nghe trên `127.0.0.1:11435` và kiểm tra khóa cho yêu cầu AI. [Mã gateway](backend/scripts/ollama-gateway.mjs)
3. Chạy `cloudflared tunnel --url http://127.0.0.1:11435`. Lấy địa chỉ HTTPS vừa tạo và đặt làm `OLLAMA_URL` trong dịch vụ API Render, cùng `OLLAMA_MODEL` và khóa `OLLAMA_API_KEY` của gateway. Quick Tunnel có URL tạm, nên cập nhật `OLLAMA_URL` nếu URL đổi sau khi chạy lại. [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

Các yêu cầu cần model trên laptop chỉ hoạt động khi Ollama, gateway và tunnel đang chạy. Tắt laptop vẫn có thể dùng giao diện, dữ liệu trên Render và các lệnh Trợ lý mà backend tự xử lý.

## Telegram

### Liên kết và dùng bot

Trên web, mở **Cài đặt → Thông báo Telegram → Kết nối với Bot Telegram**, rồi bấm **Start** trong chat riêng với bot. Mã liên kết dùng một lần và hết hạn sau 10 phút. Sau khi liên kết, chọn loại thông báo cần nhận và dùng **Gửi thử** để kiểm tra hai chiều.

| Lệnh | Kết quả |
| --- | --- |
| `/help` | Xem hướng dẫn và trạng thái liên kết. |
| `/today`, `/tomorrow`, `/week` | Xem lịch và hạn hôm nay, ngày mai hoặc bảy ngày tới. |
| `/urgent`, `/evening` | Xem hạn gấp hoặc tổng kết buổi tối. |
| `/add Thêm lịch thi cuối kỳ môn HCI901 vào ngày mai lúc 9h` | Tạo đề xuất thêm một mục. Bấm **Xác nhận** để lưu hoặc **Bỏ qua**. |
| `/deadline bài tập Deploy web của môn HCI901 sang ngày mai lúc 20h` | Đề xuất đổi hạn của bài tập, task, việc cá nhân hoặc dời ca làm. Bot cũng nhận câu bắt đầu bằng “Đổi hạn”. |
| `/unlink` | Ngắt liên kết chat Telegram khỏi tài khoản LifeOS. |

Luồng nhận tin là **Telegram → webhook hoặc polling → tìm tài khoản đã liên kết → đọc lịch hoặc tạo đề xuất → trả kết quả trong chat**. Khi bấm nút xác nhận, bot áp dụng qua backend LifeOS. Thông báo theo lịch chạy trong tiến trình API. Trên Render Free, API có thể ngủ khi không có truy cập, vì vậy bản tin gửi chủ động có thể lỡ khung giờ. [Cách Render Free xử lý dịch vụ không hoạt động](https://render.com/docs/free#spinning-down-on-idle)

### Tạo bot và đăng ký webhook

1. Tạo bot bằng `/newbot` trong **@BotFather** và lưu token vào `TELEGRAM_BOT_TOKEN` của backend. `TELEGRAM_BOT_USERNAME` là tùy chọn. `PUBLIC_APP_URL` là URL web để bot tạo nút mở LifeOS. [Hướng dẫn BotFather](https://core.telegram.org/bots/features#botfather)
2. Khi chạy backend bằng npm trên máy, có thể dùng `TELEGRAM_POLLING=true` với một bot thử nghiệm chưa gắn webhook. Trên Render, dùng `TELEGRAM_POLLING=false` và đặt `TELEGRAM_WEBHOOK_SECRET` trong **Environment** của API. Có thể tạo giá trị bằng `[guid]::NewGuid().ToString('N')` trong PowerShell.
3. Sau khi API chạy với cấu hình mới, dùng cùng secret để đăng ký webhook. Ví dụ PowerShell dưới đây trỏ tới web chính. Khi triển khai bản riêng, thay URL bằng domain có chuyển tiếp `/api/*` hoặc URL API của bản đó. [Tài liệu `setWebhook`](https://core.telegram.org/bots/api#setwebhook)

```powershell
$botToken = [System.Net.NetworkCredential]::new('', (Read-Host 'Token BotFather' -AsSecureString)).Password
$hookSecret = [System.Net.NetworkCredential]::new('', (Read-Host 'TELEGRAM_WEBHOOK_SECRET đã lưu trên Render' -AsSecureString)).Password
$body = @{
  url = 'https://loshci14.onrender.com/api/telegram/webhook'
  secret_token = $hookSecret
  allowed_updates = @('message', 'callback_query')
} | ConvertTo-Json

$telegramBotApi = "https://api.telegram.org/bot$botToken"
Invoke-RestMethod -Method Post -Uri "$telegramBotApi/setWebhook" -ContentType 'application/json' -Body $body
(Invoke-RestMethod -Uri "$telegramBotApi/getWebhookInfo").result |
  Select-Object url, pending_update_count, last_error_message
Remove-Variable botToken, hookSecret, body, telegramBotApi
```

Kiểm tra `ok` là `True`, URL trong `getWebhookInfo` đúng với bản triển khai và bot trả lời `/help` sau khi liên kết. Nếu bot nhận lệnh nhưng im lặng, xem `last_error_message` và log API của Render. [Tài liệu `getWebhookInfo`](https://core.telegram.org/bots/api#getwebhookinfo)

## Kiểm thử

Sau khi chạy migration ở môi trường phát triển, chạy `npm run db:seed:demo` trong `backend/` để tạo lịch, công việc và dự án mẫu. Đăng nhập bằng `uet-demo@lifeos.local` và mật khẩu `UETLifeOS123!` trên cơ sở dữ liệu cục bộ.

Chạy các kiểm tra sau từ thư mục gốc, sau khi đã cài dependency cho cả hai thư mục.

```sh
npm --prefix backend test
npm --prefix backend run build
npm --prefix frontend run build
```

Các bài kiểm thử backend bao gồm đọc giờ, phân tích yêu cầu tiếng Việt, đổi hạn, tạo lịch thi, xếp lịch và thông báo Telegram. [Bài kiểm thử backend](backend/test)

## Triển khai Render

| Dịch vụ | Vai trò |
| --- | --- |
| `loshci14` | Web chính trên Render Static Site. Phục vụ giao diện React và chuyển tiếp `/api/*`, `/health` đến backend. |
| `loshci14-v2-api` | API Express trên Render Web Service. Xử lý đăng nhập, dữ liệu, Trợ lý và Telegram. Chạy migration khi khởi động. |

1. Chuẩn bị một PostgreSQL mà Render kết nối được. Tạo Blueprint từ repo GitHub với cấu hình phù hợp cho hai dịch vụ. Nếu tạo bản riêng, sửa tên dịch vụ và các URL đích trong `render.yaml` cho bản của bạn. [Cấu hình Render](render.yaml)
2. Đặt `DATABASE_URL` và `ASSISTANT_SETTINGS_KEY` trên dịch vụ API. Đặt `CORS_ORIGIN` theo domain web. Khi dùng proxy cùng domain, để `VITE_API_URL` là URL của web. Giữ các quy tắc `/api/*` và `/health` trước quy tắc `/*` phục vụ React.
3. Kết nối GitHub và đặt cả hai dịch vụ theo nhánh `main`, **Auto-Deploy → On Commit**. Sau khi push, kiểm tra mục **Deploys** và đối chiếu mã commit đang báo **Live** trên từng dịch vụ có thay đổi. [Hướng dẫn Auto-Deploy của Render](https://render.com/docs/deploys#automatic-deploys)
4. Mở `/health` trên domain chính rồi thử đăng nhập LifeOS để kiểm tra tuyến web → API → PostgreSQL. [Web chính](https://loshci14.onrender.com/) · [Health check](https://loshci14.onrender.com/health)

### Xử lý lỗi thường gặp

| Hiện tượng | Cách kiểm tra |
| --- | --- |
| Docker báo lỗi kết nối daemon | Mở Docker Desktop, chờ engine sẵn sàng rồi chạy lại lệnh Compose. |
| API báo lỗi PostgreSQL hoặc thiếu bảng | Kiểm tra `DATABASE_URL`, trạng thái cơ sở dữ liệu và log migration của API. Với môi trường phát triển, chạy `npm run db:migrate` trong `backend/`. |
| Web mở được nhưng đăng nhập báo `Failed to fetch` | Mở `/health` trên domain web. Kiểm tra trạng thái API, quy tắc chuyển tiếp và `VITE_API_URL`. Nếu gọi API qua origin khác, kiểm tra thêm `CORS_ORIGIN`. |
| Ollama chạy trên laptop nhưng Trợ lý báo lỗi | Kiểm tra model đã tải, gateway và tunnel đang chạy. Đối chiếu URL tunnel, tên model và khóa trong **Environment** của API. |
| Bot không nhận `/help` hoặc không phản hồi nút xác nhận | Kiểm tra `getWebhookInfo`, log API, `TELEGRAM_WEBHOOK_SECRET` và hai loại cập nhật `message`, `callback_query`. |

## Nhóm thực hiện

Dự án thuộc học phần **Tương tác người – máy**, lớp **INT2041 1**, giảng viên **Ngô Thị Duyên**.

- Trần Đình Hiếu
- Hồ Văn Tiến Nguyên
- Bùi Quang Huy
- Nguyễn Mạnh Hoàng
