import axios from 'axios'
import { toast } from 'sonner'
import { MENSAJE_DEMASIADOS_INTENTOS } from '@/lib/errors'

declare module 'axios' {
  interface AxiosRequestConfig {
    /** Códigos HTTP esperados que no deben disparar toast.error global (ej. 404 en /periodos/activo). */
    silentStatuses?: number[]
  }
}

// Rutas donde un 401 indica contraseña de confirmación incorrecta, no sesión vencida.
const RUTAS_401_SIN_LOGOUT = [
  '/auth/login',
  '/auth/change-password',
  '/backup/verify-password',
  '/backup/restore',
]

function normalizarMensajeError(raw: unknown): string | null {
  if (Array.isArray(raw)) {
    const joined = raw.filter((v) => typeof v === 'string' && v.trim()).join(' · ')
    return joined || null
  }
  if (typeof raw === 'string' && raw.trim()) return raw
  return null
}

async function extraerMensajeDesdeRespuesta(data: unknown): Promise<string | null> {
  if (data instanceof Blob) {
    try {
      const text = await data.text()
      const parsed = JSON.parse(text) as { message?: unknown }
      return normalizarMensajeError(parsed?.message)
    } catch {
      return null
    }
  }
  if (data && typeof data === 'object' && 'message' in data) {
    return normalizarMensajeError((data as { message?: unknown }).message)
  }
  return null
}

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1',
  headers: { 'Content-Type': 'application/json' },
  // Serializa arrays como `?role=A&role=B` en vez de `?role[]=A` (compatible con Express 5).
  paramsSerializer: { indexes: null },
})

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('sigu_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const status = err.response?.status as number | undefined
    const url = String(err.config?.url ?? '')
    const esRutaSinLogout = RUTAS_401_SIN_LOGOUT.some((r) => url.includes(r))

    if (status === 401 && !esRutaSinLogout) {
      localStorage.removeItem('sigu_token')
      localStorage.removeItem('sigu_user')
      if (window.location.pathname !== '/login') {
        window.location.href = '/login'
      }
    }

    const silenciado = status !== undefined && err.config?.silentStatuses?.includes(status)
    if (!silenciado) {
      const serverMsg = await extraerMensajeDesdeRespuesta(err.response?.data)
      const message =
        status === 429
          ? MENSAJE_DEMASIADOS_INTENTOS
          : serverMsg ||
            (status === 403
              ? 'No tiene permisos para realizar esta acción'
              : status === 404
                ? 'Recurso no encontrado'
                : status === 409
                  ? 'Conflicto: el recurso ya existe'
                  : 'Error de conexión con el servidor')

      toast.error(message)
    }
    return Promise.reject(err)
  },
)

export default api
