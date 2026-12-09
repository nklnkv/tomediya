# Тестовый стенд на VPS

Афиша открывается по HTTPS на порту 9544, панель — на 9543. Можно использовать текущий IP VPS. Если рабочая панель открывается по этому же IP, используйте отдельный профиль браузера для стенда: браузер отправляет cookie всем портам одного хоста. Отдельное DNS-имя стенда на том же IP позволяет использовать один профиль. Сертификат должен включать выбранное имя или IP в SAN.

## Подготовка сервера

Выполните один раз на VPS из проверенной копии ветки staging-vps. Нужны Bash, flock, Git, Python 3, curl, Docker и Compose v2 с поддержкой up --wait.

1. Выберите отдельного пользователя выкладки с доступом к Docker. Это привилегированный доступ. От его имени создайте отдельный bare-клон репозитория по пути `/srv/tomediya-staging-source.git`; пользователь должен иметь право записывать в клон и читать ветки origin. Для приватного репозитория используйте его учётные данные только для чтения.
2. Выполните `sudo deploy/staging/seed /путь/к/рабочему/приложению`. Источником должна быть папка с действующим файлом .publisher/schedule.sqlite и каталогами assets и outputs. Скрипт один раз создаёт согласованную копию базы, копирует портреты, шаблоны и фото. При обновлении стенда тестовые данные сохраняются.
3. Установите управляющие файлы и сценарий:

   ```bash
   sudo install -d /etc/tomediya-staging/tls
   sudo install -m 0644 deploy/staging/{compose.yaml,gateway.conf.template,booking.js} /etc/tomediya-staging/
   sudo install -m 0755 deploy/staging/release /usr/local/sbin/tomediya-staging-release
   ```

   Поместите в /etc/tomediya-staging/release.conf следующие настройки. Владелец файла — root, режим 0644. Для отдельного имени замените STAGING_HOST.

   ```bash
   SOURCE_REPO=/srv/tomediya-staging-source.git
   STAGING_HOST=77.91.112.144
   # Для собственного центра сертификации задайте путь к его открытому сертификату:
   # STAGING_CA=/etc/tomediya-staging/ca.pem
   ```

4. Установите сертификат с цепочкой в /etc/tomediya-staging/tls/fullchain.pem, закрытый ключ в privkey.pem с режимом 0600. Создайте пароль афиши командой `sudo htpasswd -cB /etc/tomediya-staging/tls/testers.htpasswd tester`. Файл паролей должен быть доступен на чтение рабочему процессу Nginx. Разрешите вход на свободные порты 9543 и 9544 для тестировщиков в сетевом экране VPS.
5. От имени пользователя выкладки выполните `/usr/local/sbin/tomediya-staging-release staging-vps`. Сценарий выводит SHA и обе ссылки после проверки HTTPS. Для первого входа выпустите приглашение в терминале VPS:

   ```bash
   source /etc/tomediya-staging/release.conf
   export STAGING_HOST
   export STAGING_SHA=$(cat "$SOURCE_REPO/staging-current")
   docker compose --env-file /dev/null -p tomediya-staging -f /etc/tomediya-staging/compose.yaml exec publisher node publisher/first-admin.mjs admin
   ```

   Откройте приглашение, настройте пароль и TOTP. Проверьте вход на афишу с паролем tester, измените название будущего сеанса в панели и обновите афишу. Афиша показывает будущие строки копии расписания, включая черновики. Покупка билетов отключена, приложения работают во внутренней сети Docker без рабочих ключей интеграций.

## Выкладка веток через GitHub Actions

1. Создайте отдельную пару Ed25519 для стенда. Для открытого ключа в authorized_keys пользователя выкладки задайте префикс `restrict,command="/usr/local/sbin/tomediya-staging-release"`. Используйте отдельную пару от production.
2. В Settings → Environments создайте staging и разрешите запуск только из ветки main. В окружении задайте secret STAGING_SSH_KEY (закрытая часть пары), variable STAGING_TARGET (пользователь@адрес VPS) и STAGING_KNOWN_HOSTS (строка known_hosts для порта 2233 с проверенным открытым ключом VPS).
3. После включения staging.yml в main откройте Actions → Тестовый стенд → Run workflow. Выберите main как ветку самого workflow, а в поле «Ветка приложения» укажите нужную ветку проекта, содержащую режим тестовой афиши. До включения workflow тот же выпуск доступен через команду на VPS из шага 5 с именем нужной ветки.
4. Сверьте SHA в журнале с проверяемым коммитом. Сценарий собирает оба образа до переключения, использует установленный на сервере Compose и проверяет приложения и шлюз. При сбое после переключения он пробует вернуть предыдущие проверенные образы. Тестовые данные сохраняются; откат образов не откатывает изменения в базе. После проверки можно отдельно объединить изменения с main и выполнить обычную выкладку production.
