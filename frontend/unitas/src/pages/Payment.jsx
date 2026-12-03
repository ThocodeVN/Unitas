import { useCallback, useEffect, useState } from "react";
import { Link, useOutletContext } from "react-router-dom";
import Avatar from "../components/Avatar";
import ConfirmDialog from "../components/ConfirmDialog";
import { formatVND } from "../utils/format";
import {
  closeBill,
  confirmPayment,
  convertBill,
  getBill,
  getBillReceipt,
  getLandlordProof,
  rejectPayment,
} from "../services/billApi";
import {
  MoneyInput,
  Pill,
  Toast,
  dateTime,
  daysUntil,
  dueText,
  memberState,
  money,
  monthTitle,
  shiftPeriod,
  shortDate,
  thisPeriod,
  useNotice,
} from "../components/finance/kit";
import {
  FundCreditDialog,
  ImageDialog,
  LandlordDialog,
  PayDialog,
  ReasonDialog,
  ScheduleDialog,
  SplitDialog,
  TopupDialog,
} from "../components/finance/dialogs";
import RentEditor from "../components/finance/RentEditor";
import PocketList from "../components/finance/PocketList";
import "../styles/finance.css";

// Trang Thanh toán trả lời: tháng này ai phải đóng bao nhiêu, đã đóng chưa.
// Thủ quỹ làm thêm 4 việc theo thứ tự: nhập tiền nhà -> gửi cho cả phòng -> xác nhận tiền -> trả chủ nhà.
// Góp sinh hoạt: thủ quỹ gọi góp được ở đây hoặc ở Quỹ chung; số góp cộng vào phần cần đóng của mỗi người.

const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

export default function Payment() {
  const { me, room, isTreasurer } = useOutletContext();
  const [period, setPeriod] = useState(thisPeriod);
  const [bill, setBill] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useNotice();
  const [dialog, setDialog] = useState(""); // pay | landlord | credit | split | schedule | publish | receipt | proof
  const [editing, setEditing] = useState(false);
  const [pocketCount, setPocketCount] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getBill(period)
      .then(({ bill: data }) => {
        if (!active) return;
        setBill(data);
        setEditing(false);
        setLoadError("");
      })
      .catch((err) => active && setLoadError(err.message));
    return () => {
      active = false;
    };
  }, [period, reload]);

  const close = useCallback(() => setDialog(""), []);
  const loadReceipt = useCallback(() => getBillReceipt(period), [period]);
  const loadProof = useCallback(() => getLandlordProof(period), [period]);
  const done = (data, message) => {
    if (data) setBill(data);
    setDialog("");
    setNotice(message);
  };

  if (!bill || bill.period !== period) {
    return (
      <div className="fn-page">
        <MonthBar period={period} onChange={setPeriod} />
        <section className="fn-card fn-empty-card">
          {loadError ? (
            <>
              <p>{loadError}</p>
              <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setReload((n) => n + 1)}>Thử lại</button>
            </>
          ) : (
            <p>Đang tải…</p>
          )}
        </section>
      </div>
    );
  }

  // ---------- Số liệu ----------
  const members = bill.members.map((m) => ({ id: String(m.userId), name: m.fullName || m.username || "Thành viên", row: m }));
  const mine = bill.members.find((m) => m.isMe);
  const rentFees = bill.fees.filter((f) => !f.topup);
  const topups = bill.fees.filter((f) => f.topup);
  const blank = bill.blankVariable || [];
  const days = daysUntil(bill.dueDate);
  const landlord = bill.landlord;
  const living = bill.living;
  const credit = bill.fundCredit?.amount || 0;
  const rentOwers = members.filter((m) => (m.row.rentDue || 0) > 0);
  const rentPaid = rentOwers.filter((m) => rentFees.every((f) => !(m.row.perFee?.[f.id] > 0) || m.row.feeStatus?.[f.id] === "paid")).length;
  const pendingPayments = bill.payments.filter((p) => p.status === "PENDING");
  const expected = members.reduce((s, m) => s + m.row.mustPay, 0);
  const collected = members.reduce((s, m) => s + Math.min(m.row.paid, m.row.mustPay), 0);
  const isPast = period < thisPeriod();
  const canCallTopup = isTreasurer && !bill.legacy && !isPast && members.length > 0;

  const status = landlord
    ? { tone: "ok", text: "Đã trả chủ nhà" }
    : bill.closed
      ? { tone: days !== null && days < 0 && expected > collected ? "due" : "wait", text: `Đã gửi · hạn ${shortDate(bill.dueDate)}` }
      : { tone: "muted", text: "Chưa gửi tiền nhà" };

  // Việc của thủ quỹ (theo thứ tự)
  const todo = [];
  if (isTreasurer && !bill.legacy) {
    if (!bill.closed && !bill.rentTotal) todo.push({ id: "fn-rent", text: "Nhập tiền nhà tháng này", act: () => setEditing(true) });
    else if (!bill.closed && blank.length) todo.push({ id: "fn-rent", text: `Nhập ${blank.join(", ").toLowerCase()}`, act: () => setEditing(true) });
    else if (!bill.closed) todo.push({ id: "fn-rent", text: "Gửi tiền nhà cho cả phòng", act: () => setDialog("publish") });
    if (pendingPayments.length) todo.push({ id: "fn-room", text: `Xác nhận ${pendingPayments.length} lần báo đóng` });
    if (pocketCount) todo.push({ id: "fn-pockets", text: `Duyệt ${pocketCount} khoản trả trước` });
    if (bill.closed && bill.rentTotal > 0 && !landlord && rentPaid === rentOwers.length) {
      todo.push({ id: "fn-landlord", text: "Đã thu đủ, trả chủ nhà", act: () => setDialog("landlord") });
    }
  }

  const publish = async () => {
    setBusy(true);
    try {
      const { bill: data } = await closeBill(period);
      done(data, `Đã gửi tiền nhà ${monthTitle(period).toLowerCase()} cho cả phòng.`);
    } catch (err) {
      setDialog("");
      setNotice(err.message);
    } finally {
      setBusy(false);
    }
  };
  const mergeOld = async () => {
    setBusy(true);
    try {
      const { bill: data } = await convertBill(period);
      done(data, "Đã gộp các lần đóng cũ vào kỳ.");
    } catch (err) {
      setNotice(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fn-page">
      <Toast text={notice} />

      <MonthBar period={period} onChange={setPeriod}>
        <Pill tone={status.tone}>{status.text}</Pill>
      </MonthBar>

      {(bill.legacy || bill.oldFeesMissing?.length > 0) && (
        <section className="fn-banner">
          <span>
            {bill.legacy
              ? "Kỳ này tạo theo cách tính cũ."
              : `Có lần đóng trước đây cho ${bill.oldFeesMissing.map((f) => `${f.name} (${formatVND(f.total)})`).join(", ")} chưa được tính vào khoản nào.`}
            {isTreasurer ? " Bấm gộp để tính lại cho đúng." : " Chờ thủ quỹ gộp vào kỳ."}
          </span>
          {isTreasurer && <button className="fn-btn fn-btn--primary fn-btn--sm" type="button" disabled={busy} onClick={mergeOld}>Gộp vào kỳ</button>}
        </section>
      )}

      {isTreasurer && !bill.legacy && (
        <section className={`fn-todo${todo.length ? "" : " is-clear"}`} aria-label="Việc cần làm của thủ quỹ">
          <strong>{todo.length ? "Việc cần làm" : "✓ Không còn việc gì tháng này"}</strong>
          {todo.length > 0 && (
            <ol>
              {todo.map((t) => (
                <li key={t.text}>
                  <button
                    type="button"
                    onClick={() => {
                      t.act?.();
                      scrollTo(t.id);
                    }}
                  >
                    {t.text}
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      <div className="fn-grid">
        <div className="fn-col">
          {/* ---------- Phần của bạn ---------- */}
          <MyCard bill={bill} mine={mine} days={days} onPay={() => setDialog("pay")} />

          {/* ---------- Cả phòng ---------- */}
          <RoomCard
            bill={bill}
            members={members}
            meId={String(me?._id || "")}
            isTreasurer={isTreasurer}
            expected={expected}
            collected={collected}
            onUpdated={setBill}
            onNotice={setNotice}
          />
        </div>

        <div className="fn-col">
          {/* ---------- Tiền nhà tháng này ---------- */}
          <section className="fn-card" id="fn-rent">
            <header className="fn-card-head">
              <div>
                <h3>Tiền nhà {monthTitle(period).toLowerCase()}</h3>
                <p>{bill.closed ? `Đã gửi cho cả phòng ${shortDate(bill.closedAt)}` : isTreasurer ? "Nhập xong thì gửi cho cả phòng" : "Thủ quỹ đang chuẩn bị, số tiền có thể còn đổi"}</p>
              </div>
              <strong className="fn-card-total">{formatVND(bill.rentTotal)}</strong>
            </header>

            {editing ? (
              <RentEditor
                bill={bill}
                memberCount={members.length}
                onCancel={() => setEditing(false)}
                onSaved={(data) => {
                  setEditing(false);
                  done(data, bill.closed ? "Đã điều chỉnh tiền nhà và báo cả phòng." : "Đã lưu tiền nhà.");
                }}
              />
            ) : (
              <>
                {rentFees.length === 0 ? (
                  <p className="fn-muted">{isTreasurer ? "Chưa có khoản nào." : "Thủ quỹ chưa nhập tiền nhà tháng này."}</p>
                ) : (
                  <ul className="fn-lines">
                    {rentFees.map((f) => (
                      <li key={f.id}>
                        <span>
                          {f.name}
                          {f.perPerson && <small> · mỗi người</small>}
                        </span>
                        {f.variable && !f.unitAmount ? (
                          <em className="fn-missing">chưa nhập</em>
                        ) : (
                          <span>{f.perPerson ? `${formatVND(f.unitAmount)}/người` : formatVND(f.amount)}</span>
                        )}
                      </li>
                    ))}
                    {credit > 0 && (
                      <li className="is-good">
                        <span>Trừ từ quỹ dư</span>
                        <span>−{formatVND(credit)}</span>
                      </li>
                    )}
                    {members.length > 0 && bill.splitMode !== "manual" && (
                      <li className="is-total">
                        <span>Mỗi người khoảng</span>
                        <span>{formatVND(Math.round((bill.rentTotal - credit) / Math.max(1, rentOwers.length || members.length)))}</span>
                      </li>
                    )}
                  </ul>
                )}

                {(topups.length > 0 || canCallTopup) && (
                  <div className="fn-sub">
                    <div className="fn-sub-head">
                      <span className="fn-label">Góp sinh hoạt tháng này</span>
                      {canCallTopup && (
                        <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" onClick={() => setDialog("topup")}>+ Gọi góp</button>
                      )}
                    </div>
                    {topups.length > 0 ? (
                      <ul className="fn-lines">
                        {topups.map((t) => (
                          <li key={t.id}>
                            <span>{t.name}<small> · {shortDate(t.addedAt)}{t.note ? ` · ${t.note}` : ""}</small></span>
                            <span>{formatVND(t.unitAmount)}/người</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="fn-hint">Chưa gọi góp. Quỹ sinh hoạt còn {formatVND(Math.max(0, living?.balance || 0))}.</p>
                    )}
                  </div>
                )}

                {isTreasurer && !bill.legacy && (
                  <ul className="fn-settings">
                    <li>
                      <span>Hạn đóng</span>
                      <strong>{bill.dueDate ? shortDate(bill.dueDate) : "Chưa đặt"}{bill.reminders?.length ? ` · nhắc ${bill.reminders.length} lần` : ""}</strong>
                      <button className="fn-link" type="button" onClick={() => setDialog("schedule")}>Đổi</button>
                    </li>
                    {bill.sharedTotal > 0 && (
                      <li>
                        <span>Cách chia</span>
                        <strong>{bill.splitMode === "manual" ? "Nhập tay" : "Chia đều"}</strong>
                        <button className="fn-link" type="button" onClick={() => setDialog("split")}>Đổi</button>
                      </li>
                    )}
                    {!landlord && bill.sharedTotal > 0 && (credit > 0 || (living?.balance || 0) > 0) && (
                      <li>
                        <span>Trừ quỹ dư</span>
                        <strong>{credit ? formatVND(credit) : "Không"}</strong>
                        <button className="fn-link" type="button" onClick={() => setDialog("credit")}>Đổi</button>
                      </li>
                    )}
                  </ul>
                )}

                <div className="fn-actions">
                  {bill.hasReceipt && <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setDialog("receipt")}>Xem phiếu thu</button>}
                  {isTreasurer && !bill.legacy && (
                    <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setEditing(true)}>
                      {bill.closed ? "Điều chỉnh" : rentFees.length ? "Sửa / quét phiếu thu" : "Nhập tiền nhà"}
                    </button>
                  )}
                  {isTreasurer && !bill.closed && !bill.legacy && (
                    <button className="fn-btn fn-btn--primary" type="button" disabled={!bill.rentTotal || blank.length > 0} onClick={() => setDialog("publish")}>
                      Gửi cho cả phòng
                    </button>
                  )}
                </div>
                {isTreasurer && !bill.closed && blank.length > 0 && <p className="fn-hint">Nhập {blank.join(", ").toLowerCase()} trước khi gửi.</p>}
              </>
            )}

            {bill.changes?.length > 0 && (
              <details className="fn-more">
                <summary>Lịch sử điều chỉnh · {bill.changes.length} lần</summary>
                <ul className="fn-list">
                  {bill.changes.map((c, i) => (
                    <li key={i} className="fn-item">
                      <div className="fn-item-main">
                        <strong>{c.summary}</strong>
                        <small>{c.byName} · {dateTime(c.at)} · {c.reason}</small>
                      </div>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          {/* ---------- Trả chủ nhà ---------- */}
          {bill.closed && bill.rentTotal > 0 && (
            <section className={`fn-card fn-landlord${landlord ? " is-done" : ""}`} id="fn-landlord">
              <header className="fn-card-head">
                <div>
                  <h3>Trả chủ nhà</h3>
                  <p>
                    {landlord
                      ? `${shortDate(landlord.paidAt)} · ${landlord.byName} · ${landlord.source === "MEMBER" ? "thủ quỹ ứng tiền túi" : "trả từ quỹ"}`
                      : `Đã thu tiền nhà ${rentPaid}/${rentOwers.length} người${living?.rentHeld ? ` · quỹ đang giữ ${formatVND(living.rentHeld)}` : ""}`}
                  </p>
                </div>
                {landlord ? <Pill tone="ok">Đã trả {formatVND(landlord.amount)}</Pill> : <Pill tone="wait">Chưa trả</Pill>}
              </header>
              <div className="fn-actions">
                {landlord?.hasProof && <button className="fn-btn fn-btn--ghost" type="button" onClick={() => setDialog("proof")}>Xem hóa đơn</button>}
                {!landlord && isTreasurer && (
                  <button className={`fn-btn ${rentPaid === rentOwers.length ? "fn-btn--primary" : "fn-btn--ghost"}`} type="button" onClick={() => setDialog("landlord")}>
                    Ghi đã trả chủ nhà
                  </button>
                )}
              </div>
            </section>
          )}

          <PocketList isTreasurer={isTreasurer} reload={reload} onNotice={setNotice} onCount={setPocketCount} />

          {!isTreasurer && !isPast && (
            <p className="fn-foot-note">
              Tự trả tiền túi cho việc chung? Ghi ở <Link to="/giao-dich">Giao dịch</Link> để quỹ trả lại.
            </p>
          )}
        </div>
      </div>

      {/* ---------- Hộp thoại ---------- */}
      {dialog === "pay" && mine && (
        <PayDialog
          period={period}
          remaining={mine.remaining}
          bank={bill.treasurerBank}
          transferCode={`UNITAS ${room?.inviteCode || ""} ${period} ${me?.username || ""}`.replace(/\s+/g, " ").trim()}
          isTreasurer={isTreasurer}
          onClose={close}
          onDone={(data, v) => done(data, isTreasurer ? `Đã ghi ${formatVND(v)} vào quỹ.` : `Đã báo đóng ${formatVND(v)}. Chờ thủ quỹ xác nhận.`)}
        />
      )}
      {dialog === "topup" && (
        <TopupDialog
          period={period}
          memberCount={members.length}
          round={topups.length + 1}
          onClose={close}
          onDone={(data, v) => {
            done(data, `Đã gọi góp ${formatVND(v)}/người và báo cả phòng.`);
            if (!data) setReload((n) => n + 1);
          }}
        />
      )}
      {dialog === "publish" && (
        <ConfirmDialog title={`Gửi tiền nhà ${monthTitle(period).toLowerCase()}?`} confirmLabel={busy ? "Đang gửi…" : "Gửi cho cả phòng"} busy={busy} onConfirm={publish} onCancel={close}>
          Tổng {formatVND(bill.rentTotal)}{credit ? `, trừ ${formatVND(credit)} quỹ dư` : ""}, hạn {bill.dueDate ? shortDate(bill.dueDate) : "chưa đặt"}. Mỗi người nhận thông báo số tiền của mình.
          Sau khi gửi vẫn sửa được nhưng phải ghi lý do.
        </ConfirmDialog>
      )}
      {dialog === "landlord" && (
        <LandlordDialog period={period} amountDue={bill.rentTotal} onClose={close} onDone={(data) => done(data, "Đã ghi trả chủ nhà. Cả phòng xem được hóa đơn.")} />
      )}
      {dialog === "credit" && (
        <FundCreditDialog
          period={period}
          current={credit}
          available={Math.max(0, (living?.balance || 0) + credit)}
          sharedTotal={bill.sharedTotal}
          alertAt={living?.alertAt ?? 100_000}
          memberCount={rentOwers.length || members.length}
          closed={bill.closed}
          onClose={close}
          onDone={(data, v) => done(data, v ? `Đã trừ ${formatVND(v)} quỹ dư vào tiền nhà.` : "Đã bỏ trừ quỹ dư.")}
        />
      )}
      {dialog === "split" && (
        <SplitDialog
          period={period}
          sharedTotal={bill.sharedTotal}
          members={members}
          splitMode={bill.splitMode}
          manualShares={bill.manualShares}
          closed={bill.closed}
          onClose={close}
          onDone={(data) => done(data, "Đã lưu cách chia.")}
        />
      )}
      {dialog === "schedule" && (
        <ScheduleDialog
          period={period}
          dueDate={bill.dueDate}
          reminders={bill.reminders}
          repeatMonthly={bill.repeatMonthly}
          onClose={close}
          onDone={(data) => done(data, "Đã lưu hạn đóng.")}
        />
      )}
      {dialog === "receipt" && <ImageDialog title={`Phiếu thu ${monthTitle(period).toLowerCase()}`} subtitle="Ảnh phiếu thu của chủ nhà" load={loadReceipt} onClose={close} />}
      {dialog === "proof" && <ImageDialog title={`Trả chủ nhà ${monthTitle(period).toLowerCase()}`} subtitle="Hóa đơn / ảnh chuyển khoản thủ quỹ đã gửi" load={loadProof} onClose={close} />}
    </div>
  );
}

// ---------- Chọn tháng ----------
function MonthBar({ period, onChange, children }) {
  const max = shiftPeriod(thisPeriod(), 1);
  return (
    <header className="fn-head">
      <div className="fn-month">
        <button type="button" aria-label="Tháng trước" onClick={() => onChange(shiftPeriod(period, -1))}>‹</button>
        <strong>{monthTitle(period)}</strong>
        <button type="button" aria-label="Tháng sau" disabled={period >= max} onClick={() => onChange(shiftPeriod(period, 1))}>›</button>
      </div>
      {period !== thisPeriod() && (
        <button className="fn-link" type="button" onClick={() => onChange(thisPeriod())}>Về tháng này</button>
      )}
      <span className="fn-head-end">{children}</span>
    </header>
  );
}

// ---------- Phần của bạn ----------
function MyCard({ bill, mine, days, onPay }) {
  if (!mine) {
    return (
      <section className="fn-card fn-mine">
        <span className="fn-mine-label">Phần của bạn</span>
        <strong className="fn-mine-amount is-muted">Không có trong kỳ này</strong>
        <p className="fn-muted">Bạn vào phòng sau khi kỳ này được gửi.</p>
      </section>
    );
  }
  const late = bill.closed && days !== null && days < 0;
  const rentGross = (mine.rentDue || 0) + (mine.fundCreditShare || 0);
  const lastRejected = bill.payments.find((p) => p.status === "REJECTED" && String(p.user._id) === String(mine.userId));

  let state;
  if (mine.remaining > 0) state = "due";
  else if (mine.pending > 0) state = "wait";
  else if (mine.mustPay > 0) state = "paid";
  else if (!bill.closed && bill.rentTotal > 0) state = "draft";
  else state = "none";

  const head = {
    due: { label: bill.closed ? `Bạn cần đóng · hạn ${shortDate(bill.dueDate)}` : "Bạn cần góp sinh hoạt", value: formatVND(mine.remaining) },
    wait: { label: "Đã báo đóng, chờ thủ quỹ xác nhận", value: formatVND(mine.pending) },
    paid: { label: "Phần của bạn", value: "Đã đóng đủ" },
    draft: { label: "Phần của bạn (dự kiến)", value: formatVND(mine.previewMustPay) },
    none: { label: "Phần của bạn", value: "Không phải đóng" },
  }[state];

  // Bảng giải thích số tiền
  const lines = [];
  if (rentGross > 0) lines.push({ label: bill.closed ? "Tiền nhà" : "Tiền nhà (chưa gửi)", value: rentGross, muted: !bill.closed });
  if (mine.fundCreditShare > 0) lines.push({ label: "Trừ quỹ dư", value: -mine.fundCreditShare, good: true, muted: !bill.closed });
  if (mine.topupDue > 0) lines.push({ label: "Góp sinh hoạt", value: mine.topupDue });
  if (mine.carry > 0) lines.push({ label: "Dư tháng trước", value: -mine.carry, good: true });
  if (mine.carry < 0) lines.push({ label: "Nợ tháng trước", value: -mine.carry });
  const showMath = lines.length > 0 && (mine.mustPay > 0 || mine.paid > 0);

  return (
    <section className={`fn-card fn-mine is-${state}`} id="fn-mine">
      <span className="fn-mine-label">{head.label}</span>
      <strong className={`fn-mine-amount${late && state === "due" ? " is-late" : ""}${state === "paid" ? " is-ok" : ""}${state === "none" ? " is-muted" : ""}`}>
        {state === "paid" ? "✓ " : ""}{head.value}
      </strong>
      {state === "due" && bill.closed && <span className={`fn-mine-sub${late ? " is-late" : ""}`}>{dueText(days)}</span>}
      {state === "draft" && <span className="fn-mine-sub">Thủ quỹ chưa gửi, số tiền có thể còn đổi.</span>}

      {lastRejected && state !== "paid" && (
        <p className="fn-warn">Thủ quỹ báo chưa nhận được {formatVND(lastRejected.amount)} bạn báo đóng{lastRejected.note ? `: ${lastRejected.note}` : ""}.</p>
      )}

      {showMath && (
        <ul className="fn-lines fn-mine-lines">
          {lines.map((l) => (
            <li key={l.label} className={`${l.good ? "is-good" : ""}${l.muted ? " is-muted" : ""}`}>
              <span>{l.label}</span>
              <span>{money(l.value)}</span>
            </li>
          ))}
          <li className="is-total"><span>Phải đóng</span><span>{formatVND(mine.mustPay)}</span></li>
          {mine.paid > 0 && <li className="is-good"><span>Đã đóng</span><span>−{formatVND(mine.paid)}</span></li>}
          {mine.pending > 0 && <li><span>Chờ xác nhận</span><span>−{formatVND(mine.pending)}</span></li>}
          <li className="is-total"><span>Còn lại</span><span>{formatVND(mine.remaining)}</span></li>
        </ul>
      )}
      {mine.creditNext > 0 && <p className="fn-hint">{formatVND(mine.creditNext)} dư sẽ tự trừ vào tháng sau.</p>}

      {state === "due" && (
        <button className="fn-btn fn-btn--primary fn-btn--wide" type="button" onClick={onPay}>Đóng tiền</button>
      )}
    </section>
  );
}

// ---------- Cả phòng: ai đã đóng; thủ quỹ xác nhận tiền ngay tại dòng của từng người ----------
function RoomCard({ bill, members, meId, isTreasurer, expected, collected, onUpdated, onNotice }) {
  const [actual, setActual] = useState({}); // paymentId -> số tiền thật nhận được
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [rejecting, setRejecting] = useState(null);
  const pct = expected ? Math.round((collected / expected) * 100) : 0;
  const owing = members.filter((m) => m.row.mustPay > 0);
  const doneCount = owing.filter((m) => m.row.remaining === 0 && m.row.pending === 0).length;
  const confirmed = bill.payments.filter((p) => p.status === "CONFIRMED");

  const confirm = async (p) => {
    const raw = actual[p._id];
    const value = raw === undefined || raw === "" ? p.amount : Number(raw);
    if (!value) return setError("Nhập số tiền thật đã nhận.");
    setBusyId(p._id);
    setError("");
    try {
      const { bill: data } = await confirmPayment(bill.period, p._id, "ACCOUNT", value);
      onUpdated(data);
      onNotice(`Đã nhận ${formatVND(value)} từ ${p.user.fullName}, tiền đã vào quỹ.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId("");
    }
  };

  return (
    <section className="fn-card" id="fn-room">
      <header className="fn-card-head">
        <div>
          <h3>Cả phòng</h3>
          <p>{owing.length ? `${doneCount}/${owing.length} người đã đóng đủ · đã thu ${formatVND(collected)}/${formatVND(expected)}` : bill.closed ? "Không ai phải đóng thêm" : "Chưa gửi tiền nhà"}</p>
        </div>
      </header>
      {expected > 0 && (
        <div className="fn-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Tiền đã thu">
          <i style={{ width: `${pct}%` }} />
        </div>
      )}
      {error && <p className="fn-error" role="alert">{error}</p>}
      <ul className="fn-list">
        {members.map((m) => {
          const st = memberState(m.row, bill.closed);
          const waiting = isTreasurer ? bill.payments.filter((p) => p.status === "PENDING" && String(p.user._id) === m.id) : [];
          return (
            <li key={m.id} className="fn-person">
              <div className="fn-person-row">
                <Avatar user={{ fullName: m.name, avatar: m.row.avatar }} size={36} />
                <div className="fn-item-main">
                  <strong>{m.id === meId ? `${m.name} (bạn)` : m.name}</strong>
                  <small>
                    {m.row.mustPay > 0
                      ? `Đã đóng ${formatVND(m.row.paid)} / ${formatVND(m.row.mustPay)}${m.row.remaining > 0 ? ` · còn ${formatVND(m.row.remaining)}` : ""}`
                      : !bill.closed && m.row.previewMustPay > 0
                        ? `Dự kiến ${formatVND(m.row.previewMustPay)}`
                        : m.row.creditNext > 0
                          ? `Dư ${formatVND(m.row.creditNext)} sang tháng sau`
                          : "—"}
                  </small>
                </div>
                <Pill tone={st.tone}>{st.label}</Pill>
              </div>
              {waiting.map((p) => (
                <div key={p._id} className="fn-confirm">
                  <span className="fn-confirm-text">Báo đóng {formatVND(p.amount)} · {dateTime(p.createdAt)}{p.note ? ` · ${p.note}` : ""}</span>
                  <MoneyInput id={`fn-actual-${p._id}`} label={`Số tiền thật nhận từ ${m.name}`} value={actual[p._id] ?? String(p.amount)} onChange={(v) => setActual((a) => ({ ...a, [p._id]: v }))} />
                  <span className="fn-confirm-actions">
                    <button className="fn-btn fn-btn--ghost fn-btn--sm" type="button" disabled={busyId === p._id} onClick={() => setRejecting(p)}>Chưa nhận</button>
                    <button className="fn-btn fn-btn--primary fn-btn--sm" type="button" disabled={busyId === p._id} onClick={() => confirm(p)}>Đã nhận</button>
                  </span>
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {confirmed.length > 0 && (
        <details className="fn-more">
          <summary>Các lần đóng đã xác nhận · {confirmed.length} lần</summary>
          <ul className="fn-list">
            {confirmed.map((p) => (
              <li key={p._id} className="fn-item">
                <div className="fn-item-main">
                  <strong>{String(p.user._id) === meId ? "Bạn" : p.user.fullName}</strong>
                  <small>{dateTime(p.resolvedAt || p.createdAt)}{p.reportedAmount ? ` · báo ${formatVND(p.reportedAmount)}, nhận thật ${formatVND(p.amount)}` : ""}</small>
                </div>
                <strong className="fn-amount is-in">+{formatVND(p.amount)}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}

      {rejecting && (
        <ReasonDialog
          title="Chưa nhận được tiền"
          subtitle={`${rejecting.user.fullName} báo đóng ${formatVND(rejecting.amount)}`}
          label="Ghi chú cho người đóng"
          placeholder="VD: chưa thấy tiền vào tài khoản"
          required={false}
          submitLabel="Báo lại"
          onClose={() => setRejecting(null)}
          onSubmit={async (note) => {
            const p = rejecting;
            const { bill: data } = await rejectPayment(bill.period, p._id, note);
            setRejecting(null);
            onUpdated(data);
            onNotice(`Đã báo ${p.user.fullName} là chưa nhận được tiền.`);
          }}
        />
      )}
    </section>
  );
}
