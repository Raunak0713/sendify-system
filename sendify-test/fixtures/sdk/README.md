# SDK constructor fixture

`npm run test:sdk-server` constructs the installed SDK in Node.js with made-up settings and confirms that it makes no network calls. CI runs it against the npm release and against an archive of this repository's SDK. Both export the constructor from the package root, which is why this fixture doesn't use `sendify/server`. The app in this folder doesn't use the fixture.
