# LifeOS

LifeOS là ứng dụng web tiếng Việt dành cho sinh viên muốn quản lý việc học, dự án và lịch cá nhân ở cùng một nơi. Mỗi tài khoản có dữ liệu riêng. Trang **Tổng quan** giúp người dùng xem các hạn chót và tiến độ trước khi mở chi tiết từng môn học, dự án hoặc công việc.

## Tính năng

| Khu vực | Có thể làm gì |
|---|---|
| **Tổng quan** | Xem tóm tắt tiến độ dự án, kết quả học tập và hạn chót sắp tới. |
| **Học tập** | Quản lý môn học, buổi học, bài tập, kỳ thi, ghi chú, tài liệu và số buổi vắng. Theo dõi điểm theo trọng số và ghi thời lượng tự học trong **Nhật ký học**. Mục **Bài tập** gom hạn nộp từ nhiều môn. |
| **Dự án** | Chia dự án thành công việc, đặt hạn và mức ưu tiên, thiết lập phụ thuộc giữa các công việc trong cùng dự án và đính kèm tài liệu. Tab **Hạn task** gom hạn từ nhiều dự án. |
| **Thời khóa biểu** | Duyệt theo tuần hoặc xem tổng quan bốn tuần. Xem buổi học, sự kiện cá nhân, hạn chót và phiên làm việc trên cùng lịch. Đặt giờ rảnh, kéo thả phiên hoặc xem trước lịch gợi ý rồi lưu. |
| **Công việc** | Quản lý việc cá nhân diễn ra một lần và lịch làm việc lặp hàng tuần. Công việc linh hoạt có thể đưa vào hàng đợi để xếp giờ sau. |
| **Trợ lý LifeOS** | Đặt câu hỏi về dữ liệu tài khoản, mở chat trong ngữ cảnh môn học hoặc dự án và xem lại đề xuất trước khi áp dụng. |
| **Tài khoản và giao diện** | Đăng ký, đăng nhập, cập nhật hồ sơ, đổi mật khẩu, tìm kiếm và chuyển giữa giao diện sáng và tối. |

### Bắt đầu sử dụng

1. Đăng ký tài khoản trên màn hình đăng nhập.
2. Vào **Học tập**, tạo môn và thêm các buổi học, bài tập hoặc kỳ thi. Thêm đầu điểm và trọng số nếu muốn theo dõi kết quả môn.
3. Vào **Dự án**, tạo dự án rồi thêm công việc và hạn chót. Có thể tạo việc cá nhân riêng trong **Công việc**.
4. Vào **Thời khóa biểu**, khai báo giờ rảnh và xếp thời gian làm việc. Khi dùng gợi ý, xem lại và chỉnh các phiên trước khi lưu.
5. Quay lại **Tổng quan** để theo dõi các hạn sắp đến.

## Chạy nhanh bằng Docker

Cài Docker và Docker Compose. Clone dự án rồi chạy từ thư mục gốc.

```sh
git clone https://github.com/Dinhhieu295/LOSHCI14.git
cd LOSHCI14
docker compose up --build -d
docker compose ps
```

| Dịch vụ | Địa chỉ mặc định |
|---|---|
| Ứng dụng | [http://localhost:5173](http://localhost:5173) |
| API health check | [http://localhost:4000/health](http://localhost:4000/health) |
| PostgreSQL cục bộ | `127.0.0.1:5432` |

Compose khởi động PostgreSQL trước. Backend chạy migration rồi khởi động Express. Nginx phục vụ frontend và chuyển tiếp các yêu cầu API. Dữ liệu PostgreSQL nằm trong Docker volume để có thể dùng lại sau khi dừng và khởi động container.

Khi cần xem log hoặc dừng ứng dụng:

```sh
docker compose logs --tail=100 api db frontend
docker compose stop
```

## Phát triển cục bộ

Cần Node.js 22 trở lên, npm và PostgreSQL. Ví dụ dưới đây dùng PowerShell và chỉ chạy PostgreSQL bằng Docker.

Từ thư mục gốc, khởi động cơ sở dữ liệu:

```powershell
docker compose up -d --wait db
```

Mở terminal cho backend:

```powershell
cd backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npm run db:migrate
npm run dev
```

Mở terminal khác từ thư mục gốc cho frontend:

```powershell
cd frontend
npm ci
npm run dev
```

Mở [LifeOS](http://localhost:5173). Vite chuyển tiếp `/api` và `/health` tới backend ở `http://127.0.0.1:4000`. Có thể dùng PostgreSQL sẵn có bằng cách đặt `DATABASE_URL` trong `backend/.env` trước khi chạy migration.

Để xác nhận backend kết nối được với cơ sở dữ liệu:

```powershell
Invoke-RestMethod http://localhost:4000/health
```

Kết quả dự kiến:

```json
{"status":"ok","database":"postgres"}
```

Chạy `npm run build` trong từng thư mục `backend/` và `frontend/` để tạo bản build tương ứng trong `dist/`.

### Xử lý lỗi khởi động

| Hiện tượng | Cách kiểm tra |
|---|---|
| Docker báo lỗi kết nối daemon | Mở Docker Desktop, chờ engine sẵn sàng rồi chạy lại lệnh Compose. |
| API báo không kết nối được PostgreSQL | Kiểm tra `docker compose ps db`, cổng PostgreSQL và `DATABASE_URL` trong môi trường đang chạy backend. |
| API báo thiếu bảng hoặc cột | Chạy `npm run db:migrate` trong `backend/` với đúng kết nối PostgreSQL. |
| Frontend mở được nhưng yêu cầu API lỗi | Kiểm tra `/health` trực tiếp trên backend, cấu hình đích proxy và log API. Nếu dùng hai origin khác nhau, kiểm tra `CORS_ORIGIN`. |

## Cấu hình môi trường

Xem [mẫu backend](backend/.env.example) và [mẫu frontend](frontend/.env.example). Lưu chuỗi kết nối, khóa mã hóa và khóa API trong môi trường chạy ứng dụng hoặc trình quản lý bí mật của dịch vụ triển khai.

| Biến | Vai trò |
|---|---|
| `DATABASE_URL` | Chuỗi kết nối PostgreSQL mà backend và migration sử dụng. |
| `HOST`, `PORT` | Địa chỉ và cổng backend lắng nghe. Mặc định cục bộ là `127.0.0.1:4000`. |
| `CORS_ORIGIN` | Origin frontend mà API cho phép. Mặc định là `http://localhost:5173`. |
| `SESSION_TTL_DAYS` | Thời hạn phiên đăng nhập theo ngày. Mặc định là 30. |
| `VITE_API_PROXY` | Đích proxy của Vite khi phát triển. Đặt trong môi trường tiến trình trước khi chạy `npm run dev` nếu cần đổi đích. |
| `VITE_API_URL` | Origin công khai của API khi build frontend để triển khai riêng. |
| `ASSISTANT_SETTINGS_KEY` | Khóa bí mật của backend để mã hóa API key do người dùng lưu. |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | Cấu hình OpenAI mặc định tùy chọn ở backend. |
| `OLLAMA_URL`, `OLLAMA_MODEL`, `OLLAMA_API_KEY` | URL và model của máy chủ Ollama do người vận hành cấu hình. Đặt khóa máy chủ nếu endpoint yêu cầu xác thực. |

## Trợ lý AI

LifeOS hỗ trợ OpenAI, Google Gemini, GroqCloud và Ollama. Sau khi đăng nhập, mở **Cài đặt → Trợ lý AI** để chọn kết nối.

- **Nhà cung cấp qua API** yêu cầu khóa của nhà cung cấp. Để backend lưu API key cá nhân, đặt `ASSISTANT_SETTINGS_KEY` thành giá trị ngẫu nhiên từ 32 ký tự trở lên. Giữ giá trị này qua các lần khởi động hoặc triển khai để đọc được khóa đã lưu.
- **Ollama** nhận API key cá nhân và model từ [danh mục Ollama Cloud](https://ollama.com/search?c=cloud). Để dùng model tự vận hành, cấu hình `OLLAMA_URL` thành endpoint mà backend truy cập được và đặt tên model bằng `OLLAMA_MODEL`. Nếu backend chạy cùng máy với Ollama, có thể dùng `http://127.0.0.1:11434`.

Nút **Trợ lý** mở chat chung hoặc chat của môn học hay dự án đang xem. Ví dụ, khi nhập “Tạo dự án Thiết kế giao diện”, LifeOS hiện đề xuất để người dùng kiểm tra rồi chọn **Áp dụng** hoặc **Bỏ qua**. Tệp lưu vào không gian làm việc có giới hạn 10 MB mỗi tệp. Tệp gửi để phân tích có giới hạn 6 MB và định dạng hỗ trợ tùy kết nối. Nội dung chat, dữ liệu liên quan đến yêu cầu và tệp dùng để phân tích có thể được gửi tới nhà cung cấp đã chọn.

## Kiến trúc

Frontend dùng React 19, TypeScript, Vite và Lucide React. Backend dùng Express 5, TypeScript và Zod. Repository dùng Kysely để truy cập PostgreSQL 17. Phiên đăng nhập dùng bearer token. Backend băm mật khẩu bằng scrypt và lưu giá trị băm của token phiên.

```mermaid
flowchart LR
    Web["React frontend"] -->|"REST API · JSON"| API["Express routes"]
    API --> Services["Application services"]
    Services --> Repository["Kysely repositories"]
    Repository --> DB[("PostgreSQL")]
```

| Đường dẫn | Nội dung |
|---|---|
| `frontend/src/` | Màn hình React, thành phần giao diện và API client |
| `backend/src/routes/` | Route xác thực, hồ sơ, dự án, học tập, công việc và lịch |
| `backend/src/application/` | Model, quy tắc nghiệp vụ và giao diện repository |
| `backend/src/infrastructure/` | Repository truy cập PostgreSQL |
| `backend/src/database/migrations/` | Thay đổi lược đồ cơ sở dữ liệu theo phiên bản |
| `backend/src/assistant/` | Kết nối AI, thao tác và bản xem trước đề xuất |
| `docker-compose.yml` | Các dịch vụ chạy cục bộ |
| `render.yaml` | Blueprint triển khai frontend và API trên Render |

## Triển khai trên Render

1. Chuẩn bị cơ sở dữ liệu PostgreSQL, chẳng hạn một cơ sở dữ liệu trên Neon. Lấy chuỗi kết nối có TLS theo cấu hình của nhà cung cấp.
2. Tạo Blueprint từ nhánh GitHub chứa [render.yaml](render.yaml). Điền `DATABASE_URL` và `ASSISTANT_SETTINGS_KEY` vào dịch vụ API. Khi dùng lại cơ sở dữ liệu đã có, dùng khóa mã hóa của backend cũ để đọc được các API key đã lưu.
3. Blueprint lấy origin frontend cho `CORS_ORIGIN`, đưa origin API vào bản build frontend và chạy migration khi API khởi động.
4. Mở `/health` trên URL API để kiểm tra PostgreSQL. Sau đó mở URL frontend và đăng ký tài khoản.

### Chia sẻ model Ollama từ máy cá nhân

1. Chạy Ollama trên `127.0.0.1:11434` với model đã tải. Tạo tệp cấu hình riêng chứa `OLLAMA_MODEL` và `OLLAMA_API_KEY`. Khóa gateway cần ít nhất 32 ký tự. Giữ tệp này ngoài Git.
2. Trong thư mục `backend`, chạy `node --env-file=<đường-dẫn-tệp-cấu-hình> scripts/ollama-gateway.mjs`. Gateway lắng nghe trên `127.0.0.1:11435`, chỉ nhận yêu cầu chat có khóa hợp lệ và xử lý một yêu cầu cùng lúc.
3. Tạo tunnel HTTPS trỏ đến gateway. Với bản thử nghiệm, có thể chạy `cloudflared tunnel --url http://127.0.0.1:11435`. Trên dịch vụ API Render, đặt `OLLAMA_URL` thành URL tunnel và nhập cùng `OLLAMA_MODEL` và `OLLAMA_API_KEY` vào **Environment**.
4. Đăng nhập LifeOS và mở Trợ lý. Tài khoản chưa đặt kết nối riêng sẽ dùng Ollama nếu backend đã đặt `OLLAMA_URL` và chưa đặt `OPENAI_API_KEY`. Cần giữ máy, Ollama, gateway và tunnel hoạt động trong thời gian thử. Cập nhật `OLLAMA_URL` trên Render nếu Quick Tunnel tạo URL mới.

## Nhóm thực hiện

Dự án thuộc học phần **Tương tác người – máy**, lớp **INT2041 1**, giảng viên **Ngô Thị Duyên**.

- Trần Đình Hiếu
- Hồ Văn Tiến Nguyên
- Bùi Quang Huy
- Nguyễn Mạnh Hoàng
