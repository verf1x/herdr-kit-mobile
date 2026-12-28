# Herdr Kit Mobile

[English](README.md) · Русский

PWA подключается к компьютеру через [Herdr Kit Relay](https://github.com/verf1x/herdr-kit-relay). При возврате в приложение она проверяет связь. Пока идёт переподключение, тред остаётся на экране, а черновик можно править. Приложение для Android пока в планах.

## Сборка и проверка

Нужен Node.js 22.18 или новее. Все исходники приложения уже есть в репозитории.

```sh
npm ci --ignore-scripts
npm run build
npx playwright install chromium
npm test
```

Разместите содержимое `dist/pwa.tar.gz` в корне HTTPS-сайта ретранслятора. На том же адресе оставьте `/socket` для WebSocket. Архив поддерживает действующие ключи доступа и привязку v2. Сверьте SHA-256 с `dist/pwa.tar.gz.sha256`. CI дважды собирает архив, сравнивает байты и запускает Chromium с имитацией шлюза.

## Обновление из Kit

В [KIT_REVISION](KIT_REVISION) записан исходный коммит. Чтобы вручную обновить копию, выполните `npm run sync -- ../herdr-kit` с путём к доверенной локальной копии Kit. Команда заменит файлы из [assets.js](assets.js) версиями из коммита HEAD и скопирует лицензию MIT. Перед коммитом проверьте изменения, сверьте версии зависимостей с mobile/package-lock.json в Kit и запустите тесты.

Шесть модулей окна отвечают за режимы доступа, выбор модели, сведения о тредах и переводы. Остальные файлы взяты из каталога mobile в Kit. При сборке в архив попадают markdown-it и jsQR указанных в package-lock.json версий вместе с лицензиями.

[Herdr Kit](https://github.com/verf1x/herdr-kit) · [План и этапы](https://github.com/verf1x/herdr-kit/blob/main/docs/mobile-design.ru.md) · [Спецификация](https://github.com/verf1x/herdr-kit/issues/3)
