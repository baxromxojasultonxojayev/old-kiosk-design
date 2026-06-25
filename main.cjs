const { app, BrowserWindow, globalShortcut } = require("electron");
const path = require("path");

app.disableHardwareAcceleration();

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 900,
    fullscreen: true,
    kiosk: true,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: false,
      nodeIntegration: true,
      sandbox: false,
    },
  });

  if (process.env.NODE_ENV === "development") {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "dist/index.html"));
  }

  return win;
}

app.whenReady().then(() => {
  const win = createWindow();

  globalShortcut.register("Control+Shift+I", () => {
    const focusedWindow = BrowserWindow.getFocusedWindow();
    if (focusedWindow) {
      focusedWindow.webContents.toggleDevTools();
    }
  });
});

// const { app, BrowserWindow, globalShortcut } = require("electron");
// const path = require("path");

// // GPU va sandbox cheklovlarini o'chirish
// app.commandLine.appendSwitch("disable-gpu");
// app.commandLine.appendSwitch("in-process-gpu");
// app.commandLine.appendSwitch("no-sandbox");

// function createWindow() {
//   const win = new BrowserWindow({
//     width: 1000,
//     height: 700,
//     autoHideMenuBar: true,
//     webPreferences: {
//       contextIsolation: false,
//       nodeIntegration: true,
//       sandbox: false,
//     },
//   });

//   if (process.env.NODE_ENV === "development") {
//     console.log("Running in development");
//     win.loadURL("http://localhost:5173");
//     win.webContents.openDevTools({ mode: "detach" });
//   } else {
//     console.log("Running in production");
//     win.loadFile(path.join(__dirname, "dist/index.html"));
//   }
// }

// app.whenReady().then(() => {
//   createWindow();

//   // 🔑 Ctrl+Shift+I tugmasi bosilganda DevTools ni ochish
//   globalShortcut.register("Control+Shift+I", () => {
//     const win = BrowserWindow.getFocusedWindow();
//     if (win) {
//       win.webContents.toggleDevTools();
//     }
//   });
// });

// // 💡 MacOS uchun: barcha oynalar yopilganda app ni yopish
// app.on("window-all-closed", () => {
//   if (process.platform !== "darwin") {
//     app.quit();
//   }
// });
