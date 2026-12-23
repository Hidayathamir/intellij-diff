"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const path = require("path");
const test_electron_1 = require("@vscode/test-electron");
async function main() {
    try {
        const extensionDevelopmentPath = path.resolve(__dirname);
        const extensionTestsPath = path.resolve(__dirname, './out/test/suite/index.js');
        await (0, test_electron_1.runTests)({ extensionDevelopmentPath, extensionTestsPath, launchArgs: ['/tmp/opencode/sample-ws', '--disable-gpu'] });
    }
    catch (err) {
        console.error('Failed', err);
        process.exit(1);
    }
}
main();
//# sourceMappingURL=runTest.js.map