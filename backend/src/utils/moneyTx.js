import { AsyncLocalStorage } from "node:async_hooks";
import mongoose from "mongoose";

// Gói MỘT thao tác tiền (xác nhận đóng tiền, chi từ quỹ, trả chủ nhà...) vào transaction của MongoDB:
// mọi lệnh ghi trong đó cùng thành công, hoặc lỗi giữa chừng thì quay về như chưa làm gì.
// Không còn cảnh quỹ đã cộng mà hóa đơn chưa ghi (hay ngược lại) khi máy chủ lỗi / khởi động lại.
//
// Cách dùng: router.post("/...", moneyTx(handler)). Handler giữ nguyên như cũ:
//  - Mongoose tự gắn transaction cho mọi lệnh bên trong (transactionAsyncLocalStorage).
//  - Câu trả lời được giữ lại, chỉ gửi đi SAU khi ghi xong; trả lỗi (4xx/5xx) thì hủy mọi thứ đã ghi.
//  - MongoDB có thể chạy lại handler khi hai người sửa cùng lúc: câu trả lời cũ bị bỏ, lấy lần cuối.
//  - Việc ra ngoài (đẩy thông báo lên điện thoại) đặt bằng afterCommit(): chỉ chạy khi đã ghi xong.
// Database không hỗ trợ transaction (MongoDB chạy đơn lẻ, như bản chạy thử) thì chạy như bình thường.
mongoose.set("transactionAsyncLocalStorage", true);

const store = new AsyncLocalStorage();
let supported = null;

async function canUseTransactions() {
  if (supported === null) {
    try {
      const hello = await mongoose.connection.db.admin().command({ hello: 1 });
      supported = Boolean(hello.setName || hello.msg === "isdbgrid"); // replica set (Atlas) hoặc sharded
    } catch {
      return false; // chưa kết nối được: lần sau hỏi lại
    }
    if (!supported) console.warn("MongoDB không hỗ trợ transaction: thao tác tiền chạy không gói");
  }
  return supported;
}

// Chạy fn sau khi transaction ghi xong; ngoài transaction thì chạy luôn
export function afterCommit(fn) {
  const ctx = store.getStore();
  if (ctx) ctx.after.push(fn);
  else fn();
}

class Rollback extends Error {}

export const moneyTx = (handler) => async (req, res, next) => {
  if (!(await canUseTransactions())) return handler(req, res, next);

  const ctx = { after: [] };
  let out;
  try {
    await store.run(ctx, () =>
      mongoose.connection.transaction(async () => {
        // Mỗi lần chạy (kể cả chạy lại) bắt đầu sạch
        ctx.after = [];
        out = { status: 200, kind: "", body: undefined, error: null };
        const held = Object.create(res);
        held.status = (code) => {
          out.status = code;
          return held;
        };
        held.sendStatus = (code) => {
          out.status = code;
          out.kind = "end";
          return held;
        };
        held.json = (body) => {
          out.kind = "json";
          out.body = body;
          return held;
        };
        held.send = (body) => {
          out.kind = "send";
          out.body = body;
          return held;
        };
        held.end = (body) => {
          out.kind = "end";
          out.body = body;
          return held;
        };
        await handler(req, held, (err) => {
          out.error = err || null;
        });
        if (out.error) throw out.error;
        if (out.status >= 400) throw new Rollback();
      }),
    );
  } catch (err) {
    if (!(err instanceof Rollback)) return next(err);
  }

  res.status(out.status);
  if (out.kind === "json") res.json(out.body);
  else if (out.kind === "send") res.send(out.body);
  else res.end(out.body);
  if (out.status < 400) for (const fn of ctx.after) Promise.resolve().then(fn).catch(() => {});
};
