## Ручная выкладка сайта и панели

В GitHub Actions выберите «Ручной деплой», ветку main и режим. По умолчанию check скачивает текущий main на VPS, сверяет полный SHA запуска, собирает оба образа и проверяет конфигурацию Compose. Образы с тегом SHA остаются на VPS. Работающие контейнеры продолжают обслуживать запросы. Режим deploy выполняет те же проверки, затем применяет образы к website и publisher и ждёт запуска обоих сервисов. Готовность приложения после запуска проверьте через штатные адреса сайта и панели.

### Однократная настройка VPS

1. Установите Git, Bash, flock, Docker и Compose v2 с поддержкой up --wait. Для выделенного пользователя выкладки настройте доступ к Docker (это привилегированный доступ), чтение рабочего каталога приложения и запись в отдельный bare-клон nklnkv/tomediya. У origin этого клона должен быть доступ на чтение main. Сборка требует доступа к реестру образов и репозиториям пакетов.
2. Установите проверенный файл из PR командой `sudo install -o root -g root -m 0755 deploy/vps-release /usr/local/sbin/tomediya-release`. Создайте доступный для чтения файл /etc/tomediya-release.conf, который может изменять только root. Пример значений ниже. Подставьте **действующие** каталог и имя проекта Compose (имя можно сверить через docker compose ls), перечислите основной файл и все рабочие override через двоеточие в прежнем порядке. Сценарий использует эти серверные настройки, включая сеть, туннель, .env, SQLite и каталоги данных. Изменения compose.yaml из Git в рабочую конфигурацию администратор переносит отдельно.

   ```bash
   APP_DIR=/srv/tomediya
   SOURCE_REPO=/srv/tomediya-source.git
   COMPOSE_PROJECT_NAME=tomediya
   COMPOSE_FILE=/srv/tomediya/compose.yaml
   ```

3. Создайте отдельную пару Ed25519 на доверенной машине, например `ssh-keygen -t ed25519 -N '' -f ./tomediya-actions -C tomediya-actions`. В authorized_keys пользователя выкладки установите **одну строку** с указанным ниже префиксом и полным содержимым tomediya-actions.pub вместо обозначенного открытого ключа. Права на .ssh и authorized_keys — 700 и 600.

   ```text
   restrict,command="/usr/local/sbin/tomediya-release" ssh-ed25519 <открытый-ключ-из-tomediya-actions.pub> tomediya-actions
   ```

4. В GitHub Environment **production** разрешите выкладку только из main. В secret DEPLOY_SSH_KEY сохраните закрытую часть этой пары. В variable DEPLOY_TARGET задайте user@hostname (порт 22). В DEPLOY_KNOWN_HOSTS поместите строку «hostname ssh-ed25519 ключ_хоста», сверив ключ через доверенную консоль VPS с /etc/ssh/ssh_host_ed25519_key.pub. Это отдельный ключ, которым сервер подтверждает свою подлинность.

Первый запуск после объединения PR выполните в режиме check. Для переключения контейнеров потребуется отдельный ручной запуск deploy.
