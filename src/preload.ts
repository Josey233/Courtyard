import { contextBridge, ipcRenderer } from "electron"
contextBridge.exposeInMainWorld("courtyard", {
  call: (op: string, a?: unknown) => ipcRenderer.invoke("command", op, a),
  audio: (fn: (data: unknown) => void) => {
    const cb = (_: unknown, data: unknown) => fn(data)
    ipcRenderer.on("audio", cb)
    return () => ipcRenderer.removeListener("audio", cb)
  },
  listen: (fn: (key: string) => void) => {
    const cb = (_: unknown, k: string) => fn(k)
    ipcRenderer.on("changed", cb)
    return () => ipcRenderer.removeListener("changed", cb)
  },
})
