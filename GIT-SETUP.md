# Публикация на GitHub

Репозиторий уже инициализирован: ветка `main`, один коммит, `.gitignore` и GitHub Actions workflow для автоматического деплоя PWA на GitHub Pages.

## Вариант 1 — ключ уже добавлен (я пушу сам)

1. GitHub → Settings → SSH and GPG keys → New SSH key → вставить публичный ключ из чата.
2. Напишите мне имя пользователя и название репозитория, я выполню:
   ```bash
   git remote add origin git@github.com:USER/REPO.git
   GIT_SSH_COMMAND="ssh -i ~/.ssh/trolleybus_sim_deploy -o IdentitiesOnly=yes" git push -u origin main
   ```
3. Дальше: Settings → Pages → Source: **GitHub Actions**. Workflow `.github/workflows/deploy.yml` соберёт и опубликует игру.
   Адрес — `https://USER.github.io/REPO/` (или `https://USER.github.io/` для репозитория `USER.github.io`).
   Проверено: сборка работает и в корне домена, и в подкаталоге — `base: './'`, все ассеты грузятся через `import.meta.env.BASE_URL`, service worker получает правильный scope.

## Что уже готово в репозитории

- Ветка `main`, коммиты с историей разработки.
- `.gitignore` (без `node_modules` и `dist`).
- `.github/workflows/deploy.yml` — сборка и публикация PWA на GitHub Pages при каждом пуше.
- Проверка подкаталога: страница, модели, текстуры, SW и запуск игры по пути `/repo/` — без единой 404.

## Вариант 2 — вы пушите сами

```bash
git clone /home/user/trolleybus-sim.bundle trolleybus-sim   # из бандла
cd trolleybus-sim && git remote add origin git@github.com:USER/REPO.git && git push -u origin main
```

Или просто скачайте папку проекта и выполните:
```bash
git init -b main && git add -A && git commit -m "init" && git remote add origin git@github.com:USER/REPO.git && git push -u origin main
```

## Важно про пути к ассетам

В проекте ассеты грузятся по абсолютным путям (`/assets/...`). Для деплоя в корень домена (`USER.github.io`) или на свой хостинг это работает как есть. Для подкаталога (`USER.github.io/REPO/`) выполните перед сборкой:

```bash
sed -i "s|base: '/',|base: './',|" vite.config.ts
```

и замените пути в коде загрузки (`src/world.ts`, `src/bus.ts`) на относительные, либо публикуйте на отдельном домене/Netlify/Vercel.
