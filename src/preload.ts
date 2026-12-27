import { contextBridge, ipcRenderer } from "electron"
contextBridge.exposeInMainWorld("courtyard", {
  call: (op: string, a?: unknown) => ipcRenderer.invoke("command", op, a),
  listen: (fn: (key: string) => void) => {
    const cb = (_: unknown, k: string) => fn(k)
    ipcRenderer.on("changed", cb)
    return () => ipcRenderer.removeListener("changed", cb)
  },
})
