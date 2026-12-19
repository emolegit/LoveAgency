import { useEffect, useRef, useState } from "react";
import { motion, MotionConfig } from "motion/react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Heart,
  MapPin,
  Maximize2,
  Send,
  X,
} from "lucide-react";
import "./catalog.css";

import type { Page, Profile } from "../../../packages/shared";
import { api, photo } from "./api";

type Props = {
  username: string;
  preview?: Profile;
  onClose?: () => void;
  openAdmin?: () => void;
};

function Gallery({
  photos,
  name,
  full,
  setFull,
}: {
  photos: string[];
  name: string;
  full: boolean;
  setFull: (value: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const change = (step: number) =>
    setIndex((i) => (i + step + photos.length) % photos.length);

  useEffect(() => {
    const element = dialog.current;
    if (full) element?.showModal();
    return () => element?.close();
  }, [full]);

  function slide(expanded: boolean) {
    return (
      <div
        className="la-slide"
        onTouchStart={(e) => {
          const point = e.touches[0];
          touch.current =
            point && e.touches.length === 1
              ? { x: point.clientX, y: point.clientY }
              : null;
        }}
        onTouchEnd={(e) => {
          const start = touch.current;
          const point = e.changedTouches[0];
          touch.current = null;
          if (!start || !point) return;
          const dx = point.clientX - start.x;
          if (Math.abs(dx) > Math.max(42, Math.abs(point.clientY - start.y)))
            change(dx > 0 ? -1 : 1);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") change(-1);
          if (e.key === "ArrowRight") change(1);
        }}
      >
        <motion.img
          key={index}
          initial={{ opacity: 0.5 }}
          animate={{ opacity: 1 }}
          src={photos[index]}
          alt={name}
          draggable={false}
        />
        <button
          className="la-round la-zoom"
          onClick={() => setFull(!expanded)}
          aria-label={expanded ? "Закрыть фото" : "На весь экран"}
        >
          {expanded ? <X /> : <Maximize2 />}
        </button>
        {photos.length > 1 && (
          <>
            <button
              className="la-round la-prev"
              aria-label="Предыдущее фото"
              onClick={() => change(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              className="la-round la-next"
              aria-label="Следующее фото"
              onClick={() => change(1)}
            >
              <ChevronRight />
            </button>
            <span className="la-count" aria-live="polite">
              {index + 1} / {photos.length}
            </span>
          </>
        )}
      </div>
    );
  }

  if (!photos.length) return null;
  return (
    <>
      {slide(false)}
      <dialog
        ref={dialog}
        aria-label="Фотографии"
        onCancel={() => setFull(false)}
      >
        {full && slide(true)}
      </dialog>
    </>
  );
}

function tap() {
  const app = window.Telegram?.WebApp;
  if (app?.isVersionAtLeast?.("6.1"))
    app.HapticFeedback?.impactOccurred("light");
}

function Detail({
  profile: p,
  preview,
  username,
}: Props & { profile: Profile }) {
  const [copied, setCopied] = useState<boolean>();
  async function copyNumber() {
    try {
      await navigator.clipboard.writeText(String(p.id));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  function contact() {
    tap();
    const text =
      "Здравствуйте! Меня заинтересовала анкета №" +
      p.id +
      ", " +
      p.name +
      ". Хотелось бы узнать подробнее о возможности знакомства";
    const url =
      "https://t.me/" +
      username.replace(/^@/, "") +
      "?text=" +
      encodeURIComponent(text);
    void api("/api/profiles/" + p.id + "/order", {
      method: "POST",
      keepalive: true,
    }).catch(() => {});
    const app = window.Telegram?.WebApp;
    if (app?.openTelegramLink && app.initData) app.openTelegramLink(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }
  return (
    <section className="la-info">
      <h1>
        {p.name}, {p.age}
      </h1>
      <div className="la-city">
        <MapPin />
        {p.city}
        {p.height && " · " + p.height + " см"}
      </div>
      <p>{p.summary}</p>
      {p.description && (
        <>
          <h2>О себе</h2>
          <p>{p.description}</p>
        </>
      )}
      {p.interests.length > 0 && (
        <>
          <h2>Интересы</h2>
          <ul>
            {p.interests.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </>
      )}
      {!preview && (
        <div className="la-actions">
          {copied !== undefined && (
            <small role="status">
              {copied ? "Номер скопирован" : "Скопируйте вручную — " + p.id}
            </small>
          )}
          <button onClick={copyNumber} aria-label={"Скопировать номер " + p.id}>
            {copied ? <Check /> : <Copy />} №{p.id}
          </button>
          <button className="la-primary" onClick={contact} disabled={!username}>
            <Send />
            Заказать
          </button>
        </div>
      )}
    </section>
  );
}

export default function Catalog(props: Props) {
  const { preview, onClose, openAdmin } = props;
  const [offset, setOffset] = useState(0);
  const [id, setId] = useState<number>();
  const [page, setPage] = useState<Page<Profile>>();
  const [detail, setDetail] = useState<Profile>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [full, setFull] = useState(false);
  const backButton = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const scroll = useRef(0);
  const selected = preview ?? detail;
  const inside = !!preview || id !== undefined;

  useEffect(() => {
    if (preview || (id === undefined && page)) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request =
      id === undefined
        ? api<Page<Profile>>("/api/profiles?offset=" + offset, { signal }).then(
            (value) => {
              if (!signal.aborted) setPage(value);
            },
          )
        : api<Profile>("/api/profiles/" + id, { signal }).then((value) => {
            if (!signal.aborted) setDetail(value);
          });
    request.catch(() => {
      if (!signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [offset, id, preview, attempt, page]);

  function back() {
    if (full) return setFull(false);
    if (preview) return onClose?.();
    setId(undefined);
    setDetail(undefined);
    setError(false);
    requestAnimationFrame(() => {
      previous.current?.focus({ preventScroll: true });
      window.scrollTo(0, scroll.current);
    });
  }
  useEffect(() => {
    if (!inside) return;
    const app = window.Telegram?.WebApp;
    const button = app?.isVersionAtLeast?.("6.1") ? app.BackButton : undefined;
    button?.onClick(back);
    button?.show();
    return () => {
      button?.offClick(back);
      button?.hide();
    };
  }, [inside, full, preview, onClose]);
  useEffect(() => {
    if (inside) backButton.current?.focus();
  }, [inside]);

  function move(delta: number) {
    setOffset(offset + delta);
    setPage(undefined);
    setError(false);
    window.scrollTo(0, 0);
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="la">
        <main className={inside ? "la-detail" : ""}>
          <header>
            {inside && (
              <button ref={backButton} aria-label="Назад" onClick={back}>
                <ArrowLeft />
              </button>
            )}
            <strong>
              <Heart aria-hidden="true" />
              LoveAgency
            </strong>
            <span>18+</span>
            {!inside && openAdmin && <button onClick={openAdmin}>Админ</button>}
          </header>
          {error ? (
            <div className="la-state" role="alert">
              <p>Не удалось загрузить {inside ? "анкету" : "каталог"}.</p>
              <button
                onClick={() => {
                  setError(false);
                  retry(attempt + 1);
                }}
              >
                Повторить
              </button>
              {!inside && offset > 0 && (
                <button onClick={() => move(-offset)}>В начало</button>
              )}
            </div>
          ) : inside && selected ? (
            <>
              <Gallery
                photos={selected.photos.map((k) => photo(selected.id, k))}
                name={selected.name}
                full={full}
                setFull={setFull}
              />
              <Detail profile={selected} {...props} />
            </>
          ) : !inside && page ? (
            <>
              <div className="la-heading">
                <h1>Анкеты</h1>
                <span>{page.total}</span>
              </div>
              {!page.items.length && (
                <div className="la-state" role="status">
                  Пока нет доступных анкет
                </div>
              )}
              <div className="la-grid">
                {page.items.map((p, i) => (
                  <motion.article
                    key={p.id}
                    className="la-card"
                    initial={{ y: 6 }}
                    animate={{ y: 0 }}
                    transition={{ duration: 0.2 }}
                  >
                    {p.photos[0] && (
                      <img
                        onLoad={(e) => e.currentTarget.classList.add("ready")}
                        loading={i < 4 ? "eager" : "lazy"}
                        src={photo(p.id, p.photos[0]) + "?size=card"}
                        alt=""
                      />
                    )}
                    <h2>
                      {p.name}, {p.age}
                    </h2>
                    <div className="la-city">
                      <MapPin />
                      {p.city}
                    </div>
                    <p>{p.summary}</p>
                    <button
                      aria-label={"Подробнее — " + p.name + ", " + p.age}
                      onClick={(event) => {
                        previous.current = event.currentTarget;
                        scroll.current = window.scrollY;
                        tap();
                        setId(p.id);
                        window.scrollTo(0, 0);
                      }}
                    >
                      Подробнее <ArrowUpRight />
                    </button>
                  </motion.article>
                ))}
              </div>
              {(page.total > 12 || offset > 0) && (
                <nav aria-label="Страницы">
                  <button
                    disabled={!offset}
                    aria-label="Назад"
                    onClick={() => move(-12)}
                  >
                    <ChevronLeft />
                  </button>
                  {offset / 12 + 1} / {Math.max(1, Math.ceil(page.total / 12))}
                  <button
                    disabled={offset + 12 >= page.total}
                    aria-label="Вперёд"
                    onClick={() => move(12)}
                  >
                    <ChevronRight />
                  </button>
                </nav>
              )}
            </>
          ) : (
            <div
              className={inside ? "" : "la-grid"}
              role="status"
              aria-label="Загрузка"
            >
              {Array.from({ length: inside ? 1 : 6 }, (_, i) => (
                <div key={i} className="la-loading" />
              ))}
            </div>
          )}
        </main>
      </div>
    </MotionConfig>
  );
}
