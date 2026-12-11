[![en](https://img.shields.io/badge/lang-en-red.svg)](https://github.com/marakogr/instanal/blob/master/README-en.md)


# 📊 InstAnal — Анализ чатов Instagram

> **Desktop-пересборка:** новое Rust-ядро и React/Fluent UI preview находятся в
> [`desktop/`](desktop/README.md). [Этапы](docs/desktop/ROADMAP.md) ·
> [Карточка друга и дашборды](docs/desktop/DASHBOARDS.md) ·
> [Frontend](docs/desktop/FRONTEND.md) ·
> [Установщики и релиз](docs/desktop/RELEASING.md).
> Описание ниже относится к исходному Java/Superset-прототипу.

**InstAnal** — приложение для анализа чатов Instagram с построением интерактивных дашбордов в **Apache Superset**.

Проект предназначен для извлечения данных чатов, их нормализации, расчёта метрик и визуального анализа активности общения.

---

## 🚀 Возможности

- 📥 Импорт истории чатов Instagram (JSON)
- 🧮 Подсчёт активности, рейтингов и метрик общения
- 📊 Конструктор дашбордов в Apache Superset с уже настроенными диаграммами
- 🐳 Полностью контейнеризованный запуск через Docker
- 📈 Готовая база данных PostgreSQL для аналитики

---

## 🖼️ Интерфейс

### Страница логина

![Login Page](https://github.com/marakogr/instanal/blob/master/img/login.png?raw=true)

---

### Главная
![Main page](https://github.com/marakogr/instanal/blob/master/img/main.png?raw=true)

### Импорт чата
![Main page](https://github.com/marakogr/instanal/blob/master/img/chat.png?raw=true)

### Пример аналитического дашборда

![Dashboard](https://github.com/marakogr/instanal/blob/master/img/superset.jpg?raw=true)

---

## ⚙️ Быстрый старт

### 1️⃣ Запуск контейнеров

```bash
docker compose up -d --build
```

---

### 2️⃣ Инициализация Superset

```bash
docker compose exec superset superset db upgrade

docker compose exec superset superset fab create-admin \
  --username admin \
  --firstname Admin \
  --lastname User \
  --email admin@admin.com \
  --password admin

docker compose exec superset superset init
```

---

### 3️⃣ Доступ к Superset

- URL: http://localhost:8088
- Логин: `admin`
- Пароль: `admin`

---

## 🗄️ Подключение базы данных

Добавьте источник данных в Superset:

```
postgresql+psycopg2://postgres:postgres@postgres:5432/instanal
```

---

## 📥 Импорт данных

1. Создайте свой аккаунт в приложении и добавьте друга
2. Выгрузите историю чатов Instagram (scroll to required date, go to dev tools -> network -> websocket -> copy as HAR, save as json file)
3. Выберите друга и нажмите Импорта чата, приложим полученную историю
4. После загрузки данные сразу доступны для аналитики

---

## 🧱 Архитектура проекта

```
instanal/
├── src/                    # Обработка и логика анализа
├── img/                    # Скриншоты для README
├── docker-compose.yaml     # Оркестрация сервисов
├── Dockerfile              # Сборка образов
└── README.md               # Документация проекта
```

---

## 🛠️ Стек технологий

| Компонент          | Назначение                         |
|--------------------|------------------------------------|
| Docker             | Контейнеризация                    |
| Docker Compose     | Запуск окружения                   |
| PostgreSQL         | Хранилище аналитических данных     |
| Apache Superset    | BI и визуализация                  |
| Java               | Обработка и бизнес-логика          |

---

## 💡 Идеи для развития

- 📊 Расширенные метрики общения
- 🤖 ML/AI-анализ диалогов
- 🧠 Эмоциональная окраска сообщений
- ⏱️ Анализ временных паттернов общения

---

## 👤 Автор

**Grigoriy Marakov**  
GitHub: https://github.com/marakogr
