# Публикация на GitHub

Репозиторий уже инициализирован: ветка `main`, один коммит, `.gitignore` и GitHub Actions workflow для автоматического деплоя PWA на GitHub Pages.

## Вариант 1 — ключ уже добавлен (я пушу сам)

1. GitHub → Settings → SSH and GPG keys → New SSH key → вставить публичный ключ из чата.
2. Напишите мне имя пользователя и название репозитория, я выполню:
   ```bash
   git remote add origin git@github.com:USER/REPO.git
   GIT_SSH_COMMAND="ssh -i ~/.ssh/trolleybus_sim_deploy -o IdentitiesOnly=yes" git push -u origin main
   ```
3. Дальше: Settings → Pages → Source: **GitHub Actions**. Сайт появится на `https://USER.github.io/REPO/`.
   Важно: для подпапки нужно, чтобы `base` в `vite.config.ts` был `'./'` при публикации на Pages в подкаталоге.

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
