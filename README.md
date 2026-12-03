# LifeOS

LifeOS là ứng dụng tiếng Việt giúp sinh viên quản lý việc học, dự án và lịch cá nhân. Mỗi tài khoản có dữ liệu riêng. Trang **Tổng quan** gom các hạn chót và lịch thi. Trợ lý chuyển yêu cầu tiếng Việt thành câu trả lời ngắn hoặc thẻ đề xuất để người dùng kiểm tra và xác nhận.

[Mở bản demo trên Render](https://loshci14-v2-web.onrender.com/) · [Chạy dự án](#chạy-nhanh-bằng-docker) · [Luồng xử lý](#kiến-trúc-và-luồng-dữ-liệu) · [Tích hợp Telegram dự kiến](#tích-hợp-telegram-dự-kiến)

## Tính năng

| Khu vực | Có thể làm gì |
|---|---|
| **Tổng quan** | Xem và lọc hạn bài tập, lịch thi, hạn dự án và công việc theo thời điểm. Mở trực tiếp mục cần xử lý. |
| **Học tập** | Quản lý môn học, buổi học, bài tập, kỳ thi, ghi chú, tài liệu và số buổi vắng. Theo dõi điểm theo trọng số và ghi thời lượng tự học trong **Nhật ký học**. Mục **Bài tập** gom hạn nộp từ nhiều môn. |
| **Dự án** | Chia dự án thành công việc, đặt hạn, nhập thời lượng ước tính, thiết lập phụ thuộc trong cùng dự án và đính kèm tài liệu. Tab **Hạn task** gom hạn từ nhiều dự án. |
| **Lịch trình** | Xem lịch theo tuần hoặc bốn tuần. Kéo thả phiên, khai báo giờ rảnh và nhịp sinh hoạt, xem trước lịch gợi ý rồi lưu. |
| **Công việc** | Quản lý việc cá nhân diễn ra một lần và lịch làm việc lặp hàng tuần. Công việc linh hoạt có thể đưa vào hàng đợi để xếp giờ sau. |
| **Trợ lý LifeOS** | Đặt câu hỏi về dữ liệu tài khoản, mở chat trong ngữ cảnh môn học hoặc dự án và xem lại đề xuất trước khi áp dụng. |
| **Tài khoản và giao diện** | Đăng ký, đăng nhập, cập nhật hồ sơ, đổi mật khẩu, tìm kiếm và chuyển giữa giao diện sáng và tối. |

### Bắt đầu sử dụng

1. Đăng ký tài khoản trên màn hình đăng nhập.
2. Vào **Học tập**, tạo môn và thêm các buổi học, bài tập hoặc kỳ thi. Thêm đầu điểm và trọng số nếu muốn theo dõi kết quả môn.
3. Vào **Dự án**, tạo dự án rồi thêm công việc và hạn chót. Có thể tạo việc cá nhân riêng trong **Công việc**.
4. Vào **Lịch trình**, khai báo giờ rảnh và xếp thời gian làm việc. Khi dùng gợi ý, xem lại và chỉnh các phiên trước khi lưu.
5. Quay lại **Tổng quan** để theo dõi các hạn sắp đến.

## Chạy nhanh bằng Docker

Cài Docker và Docker Compose. Clone nhánh `codex/render-ollama-scheduler` để chạy cùng phiên bản mã nguồn với bản demo. Chạy lệnh từ thư mục gốc sau khi clone.

```sh
git clone --branch codex/render-ollama-scheduler https://github.com/Dinhhieu295/LOSHCI14.git
cd LOSHCI14
docker compose up --build -d
docker compose ps
```

| Dịch vụ | Địa chỉ mặc định |
|---|---|
| Ứng dụng | [http://localhost:5173](http://localhost:5173) |
| API health check | [http://localhost:4000/health](http://localhost:4000/health) |
| PostgreSQL cục bộ | `127.0.0.1:5432` |

Compose khởi động PostgreSQL trước. Backend chạy migration rồi khởi động Express. Nginx phục vụ frontend và chuyển tiếp `/api` và `/health`. Khi backend đã ở trạng thái `healthy`, mở ứng dụng và đăng ký tài khoản. Dữ liệu PostgreSQL nằm trong Docker volume `lifeos-postgres-data` và được giữ qua lần dừng container.

Xem log hoặc dừng ứng dụng bằng các lệnh sau.

```sh
docker compose logs --tail=100 api db frontend
docker compose stop
```

## Phát triển cục bộ

Cần Node.js 22 trở lên, npm và PostgreSQL. Ví dụ dưới đây dùng PowerShell và chỉ chạy PostgreSQL bằng Docker.

Khởi động cơ sở dữ liệu từ thư mục gốc.

```powershell
docker compose up -d --wait db
```

Chạy backend trong một terminal riêng.

```powershell
cd backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run db:migrate
npm run dev
```

Chạy frontend trong terminal thứ hai từ thư mục gốc.

```powershell
cd frontend
npm ci
npm run dev
```

Vite chuyển tiếp `/api` và `/health` tới backend ở `http://127.0.0.1:4000`. Có thể dùng PostgreSQL sẵn có bằng cách đặt `DATABASE_URL` trong `backend/.env` trước khi chạy migration. [Mở LifeOS trên máy](http://localhost:5173)

Kiểm tra kết nối của backend tới PostgreSQL.

```powershell
Invoke-RestMethod http://localhost:4000/health
```

```json
{"status":"ok","database":"postgres"}
```

### Dữ liệu mẫu và kiểm thử

Muốn xem giao diện có sẵn lịch học, dự án và công việc, chạy `npm run db:seed:demo` trong `backend/` sau khi chạy migration trên cơ sở dữ liệu cục bộ. Tài khoản mẫu là `uet-demo@lifeos.local` với mật khẩu `UETLifeOS123!`.

| Thư mục | Lệnh | Kiểm tra |
|---|---|---|
| `backend/` | `npm test` | Quy tắc xếp lịch, đọc giờ và phân tích giờ từ câu tiếng Việt |
| `backend/` | `npm run build` | Biên dịch backend vào `backend/dist/` |
| `frontend/` | `npm run build` | Kiểm tra TypeScript và build giao diện vào `frontend/dist/` |

### Xử lý lỗi khởi động

| Hiện tượng | Cách kiểm tra |
|---|---|
| Docker báo lỗi kết nối daemon | Mở Docker Desktop, chờ engine sẵn sàng rồi chạy lại lệnh Compose. |
| API báo không kết nối được PostgreSQL | Kiểm tra `docker compose ps db`, cổng PostgreSQL và `DATABASE_URL` trong môi trường đang chạy backend. |
| API báo thiếu bảng hoặc cột | Chạy `npm run db:migrate` trong `backend/` với đúng kết nối PostgreSQL. |
| Frontend mở được nhưng yêu cầu API lỗi | Kiểm tra `/health` trực tiếp trên backend, cấu hình đích proxy và log API. Nếu dùng hai origin khác nhau, kiểm tra `CORS_ORIGIN`. |

## Cấu hình môi trường

Lưu chuỗi kết nối, khóa mã hóa và khóa API trong môi trường chạy ứng dụng hoặc trình quản lý bí mật của dịch vụ triển khai. Biến `VITE_*` dùng cho frontend, vì vậy hãy giữ khóa và token ở backend. [Mẫu backend](backend/.env.example) · [Mẫu frontend](frontend/.env.example)

| Biến | Vai trò |
|---|---|
| `DATABASE_URL` | Chuỗi kết nối PostgreSQL mà backend và migration sử dụng. |
| `HOST`, `PORT` | Địa chỉ và cổng backend lắng nghe. Mặc định cục bộ là `127.0.0.1:4000`. |
| `CORS_ORIGIN` | Origin frontend mà API cho phép. Mặc định là `http://localhost:5173`. |
| `SESSION_TTL_DAYS` | Thời hạn phiên đăng nhập theo ngày. Mặc định là 30. |
| `VITE_API_PROXY` | Đích proxy của Vite khi phát triển. Đặt trong môi trường tiến trình trước khi chạy `npm run dev` nếu cần đổi đích. |
| `VITE_API_URL` | Origin công khai của API khi build frontend để triển khai riêng. |
| `ASSISTANT_SETTINGS_KEY` | Khóa backend dài ít nhất 32 ký tự để mã hóa API key do người dùng lưu. Dùng cùng giá trị qua các lần triển khai để đọc khóa đã lưu. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Cấu hình OpenAI mặc định tùy chọn ở backend. |
| `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_API_KEY` | URL và model của máy chủ Ollama do người vận hành cấu hình. Đặt khóa máy chủ nếu endpoint yêu cầu xác thực. |

## Kiến trúc và luồng dữ liệu

Frontend dùng React, TypeScript và Vite. Backend dùng Express và Zod. Tầng repository dùng Kysely để đọc và ghi PostgreSQL. PostgreSQL giữ dữ liệu nghiệp vụ, phiên đăng nhập, lịch sử hội thoại, cấu hình AI và các tệp đã lưu. Migration quản lý cấu trúc bảng theo phiên bản để có thể cập nhật ứng dụng trên cơ sở dữ liệu đã có dữ liệu.

```mermaid
flowchart LR
    Web["Giao diện React"] <-->|"HTTP và JSON"| API["Express API"]
    API --> Services["Quy tắc nghiệp vụ"]
    API --> Assistant["Trợ lý LifeOS"]
    Assistant -->|"Phân tích yêu cầu"| Model["Nhà cung cấp AI"]
    Assistant -->|"Thao tác đã được xác nhận"| Services
    Services --> Repo["Repository và truy vấn Kysely"]
    Assistant -->|"Lịch sử và cấu hình"| Repo
    Repo --> DB[("PostgreSQL")]
```

### Đăng nhập và thao tác trên web

1. `POST /api/auth/register` hoặc `POST /api/auth/login` trả về token phiên. Backend băm mật khẩu bằng scrypt và lưu giá trị băm của token phiên.
2. `frontend/src/api.ts` giữ token hiện tại trong `localStorage` và gửi `Authorization: Bearer <token>` đến các route yêu cầu xác thực. Middleware xác định `userId` và `sessionId` từ phiên.
3. Route kiểm tra dữ liệu đầu vào rồi chuyển cho service hoặc repository của tính năng. Truy vấn nghiệp vụ dùng danh tính đã xác thực để giới hạn dữ liệu vào tài khoản đang dùng.
4. Khi thao tác thành công, giao diện cập nhật dữ liệu và hiển thị kết quả. Học tập, Dự án và Công việc là các nguồn dữ liệu của Tổng quan và Lịch trình.

Nhắc hạn hiện chạy trong trình duyệt khi người dùng mở ứng dụng. Khi bật tính năng, web kiểm tra công việc và bài tập đến hạn ngày mai, hiển thị nhắc nhở và dùng `localStorage` để tránh nhắc trùng.

### Hạn chót, hàng đợi và phiên làm việc

1. Người dùng tạo bài tập, công việc dự án hoặc việc cá nhân. Hạn chót cho biết khi nào việc cần xong. Thời lượng ước tính cho biết cần dành bao nhiêu phút. Một phiên làm việc là một khoảng giờ cụ thể trên lịch. Với việc cá nhân có lịch cố định, ngày dự kiến cũng được dùng làm hạn trong luồng xếp lịch.
2. Lịch trình hiển thị các khung giờ cố định như lịch học, ca làm và sự kiện. Việc linh hoạt còn thiếu giờ xuất hiện trong hàng đợi. Người dùng có thể xếp tay hoặc yêu cầu backend gợi ý nhiều phiên qua `POST /api/calendar/task-blocks/suggest`.
3. Backend tính giờ còn lại và các khoảng giờ có thể dùng dựa trên hạn, phụ thuộc, phiên đã lưu, giờ bận, giờ ngủ và tùy chọn tập trung. Việc dài có thể trải ra nhiều ngày. Kết quả gồm các phiên đề xuất và thông tin về phần chưa thể xếp.
4. Người dùng chỉnh bản xem trước rồi lưu qua `POST /api/calendar/task-blocks`. Backend kiểm tra xung đột và ghi theo giao dịch. Khi tăng thời lượng của một phiên đã lưu, backend cân đối phần tăng theo các phiên tương lai của cùng công việc, bắt đầu từ phiên xa nhất có thể điều chỉnh.

### Các nhóm API chính

| Đường dẫn | Dữ liệu hoặc thao tác |
|---|---|
| `GET /health` | Kiểm tra backend và PostgreSQL |
| `/api/auth`, `/api/profile`, `/api/personal` | Tài khoản, phiên đăng nhập, hồ sơ và dữ liệu cá nhân |
| `/api/projects`, `/api/projects/:projectId/tasks` | Dự án và công việc thuộc dự án |
| `/api/tasks` | Việc cá nhân và lịch đi làm |
| `/api/study/courses`, `/api/study/course-sessions`, `/api/study/assignments`, `/api/study/exams`, `/api/study/schedule` | Môn, ca học, bài tập, kỳ thi và sự kiện |
| `/api/planning/availability`, `/api/calendar/preferences`, `/api/calendar/task-blocks` | Giờ rảnh, tùy chọn xếp lịch, gợi ý và phiên đã lưu |
| `/api/assistant` | Cấu hình AI, hội thoại, trích dữ liệu từ tệp và xử lý đề xuất |

### Đọc mã theo tính năng

| Đường dẫn | Nội dung |
|---|---|
| [App.tsx](frontend/src/App.tsx) và [api.ts](frontend/src/api.ts) | Điều hướng, trạng thái dùng chung và HTTP client của web |
| [app.ts](backend/src/app.ts) và [routes](backend/src/routes) | Các route Express, xác thực và kiểm tra đầu vào |
| [application](backend/src/application) | Model, quy tắc nghiệp vụ và giao diện repository |
| [repositories](backend/src/infrastructure/repositories) và [migrations](backend/src/database/migrations) | Đọc ghi dữ liệu và thay đổi cấu trúc bảng |
| [TimetablePage.tsx](frontend/src/TimetablePage.tsx), [calendar routes](backend/src/routes/calendar.ts) và [calendar-planner.ts](backend/src/application/services/calendar-planner.ts) | Giao diện lịch, endpoint và thuật toán chọn giờ |
| [LifeOsAssistant.tsx](frontend/src/LifeOsAssistant.tsx), [assistant router](backend/src/assistant/router.ts), [actions.ts](backend/src/assistant/actions.ts) và [provider.ts](backend/src/assistant/provider.ts) | Hiển thị thẻ, điều phối hội thoại, danh mục thao tác và gọi model |

## Trợ lý AI

Mở **Cài đặt → Trợ lý AI** để kết nối OpenAI, Google Gemini, GroqCloud hoặc Ollama. Khi backend có `OPENAI_API_KEY`, OpenAI là kết nối mặc định. Khi backend chỉ cấu hình `OLLAMA_URL`, Ollama là kết nối mặc định. Người dùng có thể chọn kết nối riêng. Với Ollama Cloud, nhập API key cá nhân và chọn model tương ứng. [Danh mục model Ollama Cloud](https://ollama.com/search?c=cloud)

1. Web gửi nội dung tới `POST /api/assistant/chat` cùng múi giờ và ngữ cảnh môn học hoặc dự án nếu đang ở trang tương ứng.
2. Backend dùng quy tắc cục bộ cho các yêu cầu đã nhận diện được và gọi model khi cần. Model chỉ có danh mục công cụ LifeOS do backend cung cấp. Các thao tác ghi trả về thẻ đề xuất với các ô có thể sửa. Trường tùy chọn chưa rõ có thể để trống. Những trường bắt buộc được kiểm tra khi người dùng áp dụng.
3. Web đọc `reply` và `changes` từ phản hồi. Web có thể chỉnh thẻ qua `PATCH /api/assistant/changes/:id`, áp dụng qua `POST /api/assistant/changes/:id/apply` hoặc bỏ đề xuất qua `DELETE /api/assistant/changes/:id`.
4. Backend chỉ cho cùng tài khoản và cùng phiên thao tác trên thẻ. Đề xuất hiện nằm trong bộ nhớ tiến trình và hết hạn sau 10 phút. Lịch sử hội thoại được lưu trong PostgreSQL. Nếu backend khởi động lại, người dùng có thể gửi lại yêu cầu để tạo đề xuất mới.

Ví dụ, “Thêm lịch đi ăn sinh nhật bạn vào tối ngày kia” mở thẻ **Thêm việc cá nhân**. Người dùng có thể bổ sung giờ trực tiếp trên thẻ rồi bấm **Áp dụng**. Với câu “Liệt kê bài tập sắp đến hạn”, Trợ lý có thể trả lời ngay.

Đây là payload của lượt chat chung. Khi mở chat của môn hoặc dự án, web bổ sung `scope` gồm `kind` (`course` hoặc `project`) và `id` của mục tương ứng. API lấy danh tính từ bearer token của phiên.

```json
{
  "messages": [
    { "role": "user", "content": "Thêm lịch đi ăn sinh nhật bạn vào tối ngày kia" }
  ],
  "timeZone": "Asia/Ho_Chi_Minh"
}
```

Tệp đính kèm lưu trong không gian làm việc có giới hạn 10 MB mỗi tệp. Trong chat, tệp gửi cho model để phân tích có giới hạn 6 MB và định dạng hỗ trợ tùy nhà cung cấp. Nội dung liên quan tới yêu cầu, gồm tệp nếu có, có thể được gửi tới nhà cung cấp đã chọn.

## Tích hợp Telegram dự kiến

Telegram hiện ở giai đoạn thiết kế. Bản này cung cấp giao diện web và API để tái sử dụng. Bot dự kiến là một giao diện bổ sung cho cùng tài khoản LifeOS, dùng các quy tắc xếp lịch và xác nhận thao tác hiện có.

```mermaid
sequenceDiagram
    actor User as Người dùng
    participant Bot as Bot Telegram
    participant App as Backend LifeOS
    participant DB as PostgreSQL
    User->>Bot: Thêm lịch đi ăn sinh nhật bạn
    Bot->>App: Chuyển câu lệnh với danh tính đã liên kết
    App-->>Bot: Đề xuất và các ô có thể sửa
    Bot-->>User: Hiển thị thẻ và nút thao tác
    User->>Bot: Bấm Áp dụng
    Bot->>App: Kiểm tra chủ thẻ và xác nhận
    App->>DB: Lưu công việc
    App-->>Bot: Trả kết quả lưu công việc
    Bot-->>User: Báo kết quả
```

### Phạm vi bản đầu tiên

1. **Liên kết tài khoản.** Người dùng đăng nhập LifeOS trên web, tạo mã dùng một lần rồi gửi mã cho bot trong chat riêng. Backend kiểm tra hạn dùng, tiêu thụ mã và lưu liên kết giữa Telegram `from.id` và tài khoản LifeOS. Có thể thu hồi liên kết từ LifeOS. Bot sử dụng mã liên kết thay cho thông tin đăng nhập.
2. **Bắt đầu từ truy vấn đơn giản.** `/start` hướng dẫn liên kết và `/today` liệt kê các buổi học và hạn chót trong ngày. Bot gửi câu ngắn và liên kết mở chi tiết trên LifeOS. Ngày tương đối lấy theo múi giờ đã chọn cho tài khoản hoặc kênh bot.
3. **Chuyển tin nhắn thành đề xuất.** Tin nhắn tiếng Việt đi qua cùng logic Trợ lý. Bot đọc danh sách `changes` và gắn nút **Áp dụng**, **Sửa** và **Bỏ qua**. Với thẻ có nhiều ô hoặc có tệp, nút **Sửa** có thể dẫn tới màn hình web dành cho thẻ sau khi hỗ trợ mở thẻ giữa hai kênh.
4. **Xác nhận theo đúng người gửi.** Mỗi nút gửi một mã tham chiếu ngắn trong `callback_data`. Backend tra mã, kiểm tra chủ tài khoản và trạng thái thẻ rồi gọi cùng thao tác nghiệp vụ. Khi người dùng bấm hai lần hoặc Telegram gửi lại update, backend trả kết quả của lần áp dụng trước. Thẻ hết hạn cần được tạo lại. [Nút bấm Telegram](https://core.telegram.org/bots/api#inlinekeyboardbutton)

### Nơi đặt mã và cách chạy bot

- Thêm adapter Telegram ở backend để nhận `message` và `callback_query`. Khi phát triển, dùng `getUpdates`. Khi triển khai, dùng webhook HTTPS và xác thực header `X-Telegram-Bot-Api-Secret-Token` bằng secret đã đăng ký. Ghi nhận `update_id` trước khi xử lý để tránh làm trùng. Với lượt cần đợi model, lưu update vào hàng đợi rồi trả HTTP `2xx` và gửi phản hồi sau. [Telegram Bot API](https://core.telegram.org/bots/api#getting-updates)
- Giữ `TELEGRAM_BOT_TOKEN` và `TELEGRAM_WEBHOOK_SECRET` trong môi trường backend khi triển khai tích hợp. Đây là tên biến dự kiến. Đăng ký bot với BotFather và chỉ gửi nội dung cần hiển thị trong chat riêng. [Tài liệu tạo bot](https://core.telegram.org/bots/features#botfather)
- Tách logic nhận diện ý định và vòng đời đề xuất từ [assistant router](backend/src/assistant/router.ts) thành phần dùng chung cho web và bot. Route web vẫn xác thực bearer token. Adapter Telegram xác thực qua liên kết tài khoản. Cả hai gọi chung [các thao tác LifeOS](backend/src/assistant/actions.ts) và tầng nghiệp vụ.
- Nếu bot chạy khác tiến trình hoặc cần tiếp tục sửa thẻ trên web, lưu thông tin cần thiết để dựng và áp dụng đề xuất trong PostgreSQL. Đề xuất hiện gắn với `sessionId` của phiên web và chứa hàm xử lý trong bộ nhớ. Khi dùng chung nhiều kênh, cần lưu thao tác, mục đích, dữ liệu và trạng thái, rồi dựng lại thao tác từ danh mục phía backend.

Nếu bổ sung nhắc hạn chủ động qua Telegram, đặt lịch kiểm tra ở backend theo múi giờ và tùy chọn của từng tài khoản. Lưu dấu đã gửi cùng hạn chót để việc chạy lại lịch kiểm tra vẫn chỉ gửi một lần.

Kiểm thử luồng Telegram dự kiến bằng hai tài khoản LifeOS. Xác nhận rằng mỗi tài khoản chỉ thấy dữ liệu của mình, thẻ cho phép bổ sung thông tin trước khi lưu, nút **Bỏ qua** hủy đề xuất, và **Áp dụng** chỉ ghi một lần dù bấm lại. Sau khi áp dụng từ bot, mở web để kiểm tra công việc đã xuất hiện.

## Triển khai trên Render

1. Chuẩn bị cơ sở dữ liệu PostgreSQL, chẳng hạn một cơ sở dữ liệu trên Neon. Lấy chuỗi kết nối có TLS theo cấu hình của nhà cung cấp.
2. Tạo Blueprint từ nhánh GitHub chứa cấu hình. Điền `DATABASE_URL` và `ASSISTANT_SETTINGS_KEY` cho dịch vụ API. Khi dùng lại cơ sở dữ liệu cũ, dùng cùng khóa mã hóa để đọc các API key đã lưu. Nếu triển khai bản riêng, cập nhật `CORS_ORIGIN` theo URL frontend của bản đó. [Cấu hình Render](render.yaml)
3. Render build frontend với `VITE_API_URL` trỏ đến backend. API chạy migration trước khi khởi động. Khi cập nhật bản demo từ nhánh `codex/render-ollama-scheduler`, kiểm tra cả `loshci14-v2-api` và `loshci14-v2-web` dùng cùng commit. Dùng **Manual Deploy → Deploy latest commit** trên từng dịch vụ nếu bản mới chưa được triển khai.
4. Mở `/health` trên URL API để kiểm tra PostgreSQL. Sau đó mở frontend để kiểm tra đăng nhập và gọi API. [LifeOS trên Render](https://loshci14-v2-web.onrender.com/) · [Health check](https://loshci14-v2-api.onrender.com/health)

### Dùng Ollama trên máy phát triển

Chạy Ollama cùng máy với backend, tải model bằng `ollama pull qwen3.5:2b-q4_K_M` và đặt `OLLAMA_URL=http://127.0.0.1:11434` cùng `OLLAMA_MODEL=qwen3.5:2b-q4_K_M` trong `backend/.env`. Sau đó khởi động lại backend. Nếu API chạy trong container, chọn địa chỉ Ollama mà container truy cập được. [Model Qwen dùng cho LifeOS](https://ollama.com/library/qwen3.5:2b-q4_K_M)

### Chia sẻ model Ollama từ máy cá nhân

1. Chạy Ollama trên `127.0.0.1:11434` với model đã tải. Tạo tệp cấu hình riêng chứa `OLLAMA_MODEL` và `OLLAMA_API_KEY`. Khóa gateway cần ít nhất 32 ký tự. Giữ tệp này ngoài Git.
2. Trong thư mục `backend`, chạy `node --env-file=<đường-dẫn-tệp-cấu-hình> scripts/ollama-gateway.mjs`. Gateway lắng nghe trên `127.0.0.1:11435`, chỉ nhận yêu cầu chat có khóa hợp lệ và xử lý một yêu cầu cùng lúc.
3. Tạo tunnel HTTPS trỏ đến gateway. Với bản thử nghiệm, có thể chạy `cloudflared tunnel --url http://127.0.0.1:11435`. Trên dịch vụ API Render, đặt `OLLAMA_URL` thành URL tunnel và nhập cùng `OLLAMA_MODEL` và `OLLAMA_API_KEY` vào **Environment**.
4. Đăng nhập LifeOS và mở Trợ lý. Tài khoản chưa đặt kết nối riêng sẽ dùng Ollama nếu backend đã đặt `OLLAMA_URL` và chưa đặt `OPENAI_API_KEY`. Trợ lý dùng model này khi máy, Ollama, gateway và tunnel đang hoạt động. Các chức năng web do Render và PostgreSQL phục vụ tiếp tục chạy khi tắt máy. Cập nhật `OLLAMA_URL` trên Render nếu Quick Tunnel tạo URL mới.

## Nhóm thực hiện

Dự án thuộc học phần **Tương tác người – máy**, lớp **INT2041 1**, giảng viên **Ngô Thị Duyên**.

- Trần Đình Hiếu
- Hồ Văn Tiến Nguyên
- Bùi Quang Huy
- Nguyễn Mạnh Hoàng
