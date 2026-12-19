import { useEffect, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import type { Page, RecordData, Stats } from "../../../packages/shared";
import Catalog from "./Catalog";
import { api, photo } from "./api";
import "./admin.css";

type Status = RecordData["status"];
const labels: Record<Status, string> = {
  draft: "Черновик",
  review: "На проверке",
  approved: "Одобрена",
  published: "Опубликована",
  hidden: "Скрыта",
  revoked: "Согласие отозвано",
};
const choices: Record<Status, Status[]> = {
  draft: ["draft", "review"],
  review: ["draft", "review", "approved"],
  approved: ["draft", "review", "approved", "published"],
  published: ["draft", "review", "published", "hidden"],
  hidden: ["draft", "review", "hidden", "published"],
  revoked: ["revoked"],
};
const blank: RecordData = {
  id: 0,
  version: 0,
  name: "",
  city: "",
  age: 0,
  summary: "",
  status: "draft",
  adult: false,
  consent: false,
  position: 0,
  interests: [],
  photos: [],
};
const path = "/api/admin/profiles";
type Props = { username: string; onClose: () => void };
function message(e: unknown) {
  return e instanceof Error && e.name === "Error"
    ? e.message
    : "Нет ответа сервера. Проверьте соединение и обновите список.";
}

export default function Admin({
  username,
  onClose,
  mainAdmin,
}: Props & { mainAdmin: boolean }) {
  const [page, setPage] = useState<Page<RecordData>>();
  const [stats, setStats] = useState<Stats>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [current, edit] = useState<RecordData>();
  useEffect(() => {
    if (current) return;
    let active = true;
    setError("");
    setPage(undefined);
    const timer = setTimeout(() => {
      Promise.all([
        api<Page<RecordData>>(
          path + "?offset=" + offset + "&q=" + encodeURIComponent(query.trim()),
        ),
        api<Stats>("/api/admin/stats"),
      ])
        .then(([list, numbers]) => {
          if (!active) return;
          if (offset && !list.items.length) {
            setOffset(Math.max(0, offset - 12));
            return;
          }
          setPage(list);
          setStats(numbers);
        })
        .catch((e) => {
          if (active) setError(message(e));
        });
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [offset, query, reload, current]);
  function open(record: RecordData) {
    edit(record);
    window.scrollTo(0, 0);
  }
  if (current)
    return (
      <Editor
        initial={current}
        username={username}
        onClose={() => {
          edit(undefined);
          setPage(undefined);
          window.scrollTo(0, 0);
        }}
      />
    );
  return (
    <div className="adm">
      <main>
        <header>
          <button onClick={onClose} aria-label="В каталог">
            <ArrowLeft />
          </button>
          <h1>Управление</h1>
        </header>
        <p>{mainAdmin ? "Главный администратор" : "Администратор"}</p>
        {stats && (
          <dl>
            {(
              [
                ["Всего", stats.total],
                ["В каталоге", stats.published],
                ["Просмотры", stats.views],
                ["Нажатия «Заказать»", stats.orders],
              ] as const
            ).map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <header>
          <h2>Анкеты</h2>
          <button className="accent" onClick={() => open(blank)}>
            <Plus />
            Добавить
          </button>
        </header>
        <input
          type="search"
          aria-label="Поиск анкет"
          maxLength={100}
          placeholder="Поиск анкет"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOffset(0);
          }}
        />
        {error ? (
          <p role="alert">
            {error}{" "}
            <button onClick={() => setReload(reload + 1)}>Повторить</button>
          </p>
        ) : !page ? (
          <p role="status">Загрузка…</p>
        ) : (
          <>
            {!page.items.length && <p>Анкеты не найдены</p>}
            {page.items.map((p) => (
              <button key={p.id} className="adm-row" onClick={() => open(p)}>
                {p.photos[0] && <img src={photo(p.id, p.photos[0])} alt="" />}
                <span>
                  <b>
                    №{p.id} · {p.name}, {p.age}
                  </b>
                  <small>
                    {p.city} · {labels[p.status]} · Позиция {p.position}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
            {(offset > 0 || page.total > 12) && (
              <nav>
                <button
                  disabled={!offset}
                  onClick={() => setOffset(offset - 12)}
                  aria-label="Предыдущая страница"
                >
                  <ChevronLeft />
                </button>
                {offset / 12 + 1} / {Math.ceil(page.total / 12)}
                <button
                  disabled={offset + 12 >= page.total}
                  onClick={() => setOffset(offset + 12)}
                  aria-label="Следующая страница"
                >
                  <ChevronRight />
                </button>
              </nav>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Editor({
  initial,
  onClose,
  username,
}: Props & { initial: RecordData }) {
  const [saved, setSaved] = useState(initial);
  const [p, set] = useState(initial);
  const [busy, lock] = useState(false);
  const [preview, show] = useState(false);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const frozen = saved.status === "revoked";
  const dirty = p !== saved;
  const url = path + (p.id ? "/" + p.id : "");
  const revoke = saved.consent && !p.consent;
  function update(changes: Partial<RecordData>) {
    set({ ...p, ...changes });
    fail("");
    notify("");
  }
  function leave() {
    if (!dirty || confirm("Закрыть и потерять несохранённые изменения?"))
      onClose();
  }
  function apply(record: RecordData) {
    setSaved(record);
    set(record);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail("");
    notify("");
    try {
      await action();
    } catch (e) {
      fail(
        message(e) +
          " При конфликте версий вернитесь к списку и откройте анкету заново.",
      );
    } finally {
      lock(false);
    }
  }
  async function save() {
    const interests = p.interests.map((i) => i.trim()).filter(Boolean);
    if (interests.length > 12 || interests.some((i) => i.length > 40)) {
      fail("До 12 интересов по 40 символов.");
      return;
    }
    if (
      revoke &&
      !confirm(
        "Отозвать согласие? Анкета исчезнет из каталога, дальнейшее редактирование невозможно.",
      )
    )
      return;
    if (
      !revoke &&
      p.status === "published" &&
      !confirm(
        "Сохранить анкету для публикации? Изменения текста потребуют повторной проверки.",
      )
    )
      return;
    if (
      saved.photos.some((k) => !p.photos.includes(k)) &&
      !confirm("Окончательно удалить отмеченные фотографии?")
    )
      return;
    await run(async () => {
      const result = await api<RecordData>(url, {
        method: p.id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...p,
          interests,
          status: revoke ? saved.status : p.status,
        }),
      });
      apply(result);
      notify("Сохранено · " + labels[result.status]);
    });
  }
  async function upload(files: File[]) {
    if (!files.length) return;
    if (
      files.length + p.photos.length > 10 ||
      files.some(
        (f) =>
          !["image/png", "image/jpeg", "image/webp"].includes(f.type) ||
          f.size > 8 * 1024 * 1024,
      )
    ) {
      fail("До 10 фото JPEG, PNG или WebP, каждое до 8 МБ.");
      return;
    }
    if (
      saved.status !== "draft" &&
      saved.status !== "review" &&
      !confirm(
        "Загрузка отправит анкету на проверку и уберёт из каталога. Продолжить?",
      )
    )
      return;
    await run(async () => {
      for (const [i, file] of files.entries()) {
        notify("Загрузка " + (i + 1) + " из " + files.length);
        apply(
          await api<RecordData>(url + "/photos", {
            method: "POST",
            headers: { "Content-Type": file.type },
            body: file,
          }),
        );
      }
      notify("Фотографии сохранены");
    });
  }
  function shift(i: number, step: number) {
    const photos = [...p.photos];
    const [value] = photos.splice(i, 1);
    photos.splice(i + step, 0, value);
    update({ photos });
  }
  if (preview)
    return (
      <Catalog
        preview={p}
        username={username}
        onClose={() => {
          show(false);
          window.scrollTo(0, 0);
        }}
      />
    );
  return (
    <div className="adm">
      <main>
        <header>
          <button disabled={busy} onClick={leave} aria-label="К анкетам">
            <ArrowLeft />
          </button>
          <h1>{p.id ? "Анкета №" + p.id : "Новая анкета"}</h1>
        </header>
        <p>
          {labels[saved.status]} · Версия {saved.version}
        </p>
        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy || frozen}>
            <label>
              Имя
              <input
                required
                maxLength={40}
                value={p.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            <div className="adm-pair">
              <label>
                Возраст
                <input
                  required
                  type="number"
                  min={18}
                  max={100}
                  value={p.age || ""}
                  onChange={(e) => update({ age: Number(e.target.value) })}
                />
              </label>
              <label>
                Рост, см
                <input
                  type="number"
                  min={100}
                  max={230}
                  value={p.height ?? ""}
                  onChange={(e) =>
                    update({
                      height: e.target.value
                        ? Number(e.target.value)
                        : undefined,
                    })
                  }
                />
              </label>
            </div>
            <label>
              Город
              <input
                required
                maxLength={60}
                value={p.city}
                onChange={(e) => update({ city: e.target.value })}
              />
            </label>
            <label>
              Краткое описание
              <textarea
                required
                rows={3}
                maxLength={160}
                value={p.summary}
                onChange={(e) => update({ summary: e.target.value })}
              />
            </label>
            <label>
              О себе
              <textarea
                rows={5}
                maxLength={2000}
                value={p.description ?? ""}
                onChange={(e) => update({ description: e.target.value })}
              />
            </label>
            <label>
              Интересы через запятую
              <input
                value={p.interests.join(",")}
                maxLength={510}
                onChange={(e) =>
                  update({ interests: e.target.value.split(",") })
                }
              />
            </label>
            <label>
              Позиция в каталоге
              <input
                required
                type="number"
                min={0}
                max={1000000}
                defaultValue={p.position}
                onChange={(e) => update({ position: Number(e.target.value) })}
              />
            </label>
            <h2>Фото · {p.photos.length}/10</h2>
            <small>
              Первое фото — обложка. Для загрузки сначала сохраните анкету.
              Загрузка сохраняет фото сразу.
            </small>
            {p.photos.map((key, i) => (
              <div className="adm-photo" key={key}>
                <img src={photo(p.id, key)} alt={"Фото " + (i + 1)} />
                <button
                  type="button"
                  disabled={!i}
                  aria-label="Переместить раньше"
                  onClick={() => shift(i, -1)}
                >
                  <ChevronLeft />
                </button>
                <button
                  type="button"
                  disabled={i === p.photos.length - 1}
                  aria-label="Переместить позже"
                  onClick={() => shift(i, 1)}
                >
                  <ChevronRight />
                </button>
                <button
                  type="button"
                  aria-label="Удалить фото"
                  onClick={() =>
                    update({ photos: p.photos.filter((k) => k !== key) })
                  }
                >
                  <X />
                </button>
              </div>
            ))}
            <label>
              Добавить фото до 8 МБ
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={!p.id || dirty || p.photos.length >= 10}
                onChange={(e) => {
                  void upload(Array.from(e.target.files ?? []));
                  e.target.value = "";
                }}
              />
            </label>
            <label className="adm-check">
              <input
                type="checkbox"
                required
                checked={p.adult}
                onChange={(e) => update({ adult: e.target.checked })}
              />
              Совершеннолетие проверено (18+)
            </label>
            <label className="adm-check">
              <input
                type="checkbox"
                checked={p.consent}
                onChange={(e) => update({ consent: e.target.checked })}
              />
              Получено согласие на публикацию анкеты и фото
            </label>
            {revoke ? (
              <p role="alert">
                После сохранения согласие будет отозвано навсегда.
              </p>
            ) : (
              <label>
                Статус после сохранения
                <select
                  value={p.status}
                  onChange={(e) => update({ status: e.target.value as Status })}
                >
                  {choices[saved.status].map((s) => (
                    <option key={s} value={s}>
                      {labels[s]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
          {p.id > 0 && (
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => {
                if (
                  confirm(
                    "Удалить анкету №" +
                      p.id +
                      " и все фото без возможности восстановления?",
                  )
                )
                  void run(async () => {
                    await api(url, { method: "DELETE" });
                    onClose();
                  });
              }}
            >
              Удалить анкету
            </button>
          )}
          <footer>
            {error ? (
              <small role="alert">{error}</small>
            ) : (
              <small role="status">{notice}</small>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                show(true);
                window.scrollTo(0, 0);
              }}
            >
              Просмотр
            </button>
            {!frozen && (
              <button className="accent" disabled={busy} type="submit">
                {busy ? "Подождите…" : "Сохранить"}
              </button>
            )}
          </footer>
        </form>
      </main>
    </div>
  );
}
