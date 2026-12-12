import { useState, useCallback, useEffect } from "react"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import { ProfessorsTable } from "@/components/tables/professors-table"
import { UserFormModal, type UserFormData } from "@/components/forms/user-form-modal"
import { ConfirmDeleteModal } from "@/components/forms/confirm-delete-modal"
import { ImpactoBorradoModal } from "@/components/forms/impacto-borrado-modal"
import api from "@/config/api"
import { normalizarCi } from "@/lib/validators"
import { opcionesDeSede } from "@/lib/opciones-sede"
import { ResetPasswordModal } from "@/components/forms/reset-password-modal"
import { downloadExportedFile } from "@/lib/export"
import { avisarSiCorreoBienvenidaFallo } from "@/lib/avisos-correo"
import { useAuth } from "@/contexts/AuthContext"
import { Role, type User, type SedePnf, type Clase } from "@/types"

// Fila de la tabla de docentes. Conserva nombres y apellidos por separado para editar.
interface ProfessorRow {
  id: string
  name: string
  nombres: string
  apellidos: string
  initials: string
  idNumber: string
  email: string
  sedePnfId?: string
  subjects: string[]
  status: string
}

export function ProfessorsPage() {
  const { user } = useAuth()
  // Preselecciona la búsqueda cuando se llega desde el buscador global.
  const [searchParams] = useSearchParams()
  const [users, setUsers] = useState<ProfessorRow[]>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<ProfessorRow | null>(null)
  const [deletingUser, setDeletingUser] = useState<ProfessorRow | null>(null)
  const [resettingDeviceUser, setResettingDeviceUser] = useState<ProfessorRow | null>(null)
  const [resettingPasswordUser, setResettingPasswordUser] = useState<ProfessorRow | null>(null)
  const [sedePnfOptions, setSedePnfOptions] = useState<SedePnf[]>([])
  const [sedeFilter, setSedeFilter] = useState("")
  const [pnfFilter, setPnfFilter] = useState("") // guarda un pnfId (global, no una fila sede-PNF)
  const [search, setSearch] = useState(() => searchParams.get('q') ?? "")
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchParams.get('q') ?? "")
  const [page, setPage] = useState(1)
  const [meta, setMeta] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 })
  const [orderBy, setOrderBy] = useState<'apellidos' | 'ci' | 'email'>('apellidos')
  const [orderDir, setOrderDir] = useState<'ASC' | 'DESC'>('ASC')
  const toggleSort = (key: 'apellidos' | 'ci' | 'email') => {
    setOrderDir((dir) => (orderBy === key ? (dir === 'ASC' ? 'DESC' : 'ASC') : 'ASC'))
    setOrderBy(key)
    setPage(1)
  }

  // Igual que en Estudiantes: superadmin/auditor tienen alcance global (necesitan
  // sede + PNF para acotar), rector ya viene escopado a su sede por el backend
  // (solo elige PNF dentro de ella), coordinador ya está en una sola sede-PNF.
  const isUnscoped = user?.role === Role.SUPERADMIN || user?.role === Role.AUDITOR
  const isRector = user?.role === Role.RECTOR
  const canEdit = user ? [Role.SUPERADMIN, Role.RECTOR, Role.COORDINADOR].includes(user.role) : false
  const canResetDevice = canEdit
  const canDelete = user?.role === Role.SUPERADMIN

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    api.get('/sede-pnf', { params: { limit: 200 } }).then((res) => {
      const list = res.data.data ?? res.data
      setSedePnfOptions(Array.isArray(list) ? list : [])
    }).catch(() => setSedePnfOptions([]))
  }, [])

  // Opciones de sede (solo superadmin/auditor): sedes únicas derivadas de las sede-PNF.
  const sedeOptions = isUnscoped
    ? opcionesDeSede(sedePnfOptions)
    : undefined

  // Opciones de PNF: filtro global por pnfId (deduplicado — ya hay un filtro
  // de sede aparte) — para superadmin/auditor se limitan a la sede elegida;
  // para rector, el servidor ya devuelve solo las sede-PNF de su propia sede.
  const pnfOptions =
    isUnscoped || isRector
      ? Array.from(
          new Map(
            sedePnfOptions
              .filter((sp) => !isUnscoped || !sedeFilter || sp.sedeId === sedeFilter)
              .map((sp) => [sp.pnfId, sp.pnf?.nombre ?? sp.pnfId]),
          ).entries(),
        )
          .map(([id, label]) => ({ id, label }))
          .sort((a, b) => a.label.localeCompare(b.label))
      : undefined

  const handleSedeFilterChange = (value: string) => {
    setSedeFilter(value)
    setPnfFilter("")
    setPage(1)
  }
  const handlePnfFilterChange = (value: string) => {
    setPnfFilter(value)
    setPage(1)
  }

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const params: Record<string, string | number> = { role: 'DOCENTE', page, limit: 20, orderBy, orderDir }
      if (debouncedSearch) params.q = debouncedSearch
      if (isUnscoped && sedeFilter) params.sedeId = sedeFilter
      if (pnfFilter) params.pnfId = pnfFilter
      const res = await api.get('/users', { params })
      const list: User[] = res.data.data ?? res.data
      const docentes = Array.isArray(list) ? list : []

      // Antes: una llamada a /clases por docente (N+1). Ahora: una sola
      // llamada acotada al mismo alcance de sede/PNF que /users, y se agrupa
      // por docenteId en el cliente.
      const clasesParams: Record<string, string | number> = { limit: 200 }
      if (isUnscoped && sedeFilter) clasesParams.sedeId = sedeFilter
      if (pnfFilter) clasesParams.pnfId = pnfFilter
      const clasesRes = await api.get('/clases', { params: clasesParams }).catch(() => ({ data: [] }))
      const todasLasClases = clasesRes.data.data ?? clasesRes.data
      const clasesPorDocenteId = new Map<string, Clase[]>()
      for (const c of Array.isArray(todasLasClases) ? todasLasClases : []) {
        const arr = clasesPorDocenteId.get(c.docenteId) ?? []
        arr.push(c)
        clasesPorDocenteId.set(c.docenteId, arr)
      }

      setUsers(docentes.map((u) => {
        const clases = clasesPorDocenteId.get(u.id) ?? []
        const subjects = clases
          .map((c) => c.unidadCurricular?.nombre)
          .filter((n): n is string => Boolean(n))
        return {
          id: u.id,
          name: u.nombreCompleto,
          // Se conservan por separado para editar (ver mismo fix en students/index.tsx).
          nombres: u.nombres,
          apellidos: u.apellidos,
          initials: (u.nombres?.charAt(0) ?? '') + (u.apellidos?.charAt(0) ?? ''),
          idNumber: u.ci,
          email: u.email,
          sedePnfId: u.sedePnfId ?? undefined,
          subjects,
          status: 'Activo',
        }
      }))
      if (res.data.meta) setMeta(res.data.meta)
    } catch { setUsers([]) }
    finally { setLoading(false) }
  }, [isUnscoped, sedeFilter, pnfFilter, page, debouncedSearch, orderBy, orderDir])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const handleCreate = async (data: UserFormData) => {
    const res = await api.post('/users', { ...data, role: 'DOCENTE' })
    avisarSiCorreoBienvenidaFallo(res.data)
    await fetchData()
  }

  const handleEdit = async (data: UserFormData) => {
    if (!editingUser) return
    const payload: Partial<UserFormData> = {}
    if (data.nombres) payload.nombres = data.nombres
    if (data.apellidos) payload.apellidos = data.apellidos
    if (data.email) payload.email = data.email
    if (data.sedePnfId) payload.sedePnfId = data.sedePnfId
    // Solo el superadmin puede cambiar la cédula (el API lo exige). Se envía normalizada si
    // difiere de la guardada: así se corrige una cédula que quedó sin el prefijo V-.
    if (user?.role === Role.SUPERADMIN && data.ci) {
      const ci = normalizarCi(data.ci)
      if (ci !== editingUser.idNumber) payload.ci = ci
    }
    await api.patch(`/users/${editingUser.id}`, payload)
    await fetchData()
  }

  const handleDelete = async (force: boolean) => {
    if (!deletingUser) return
    await api.delete(`/users/${deletingUser.id}`, { params: force ? { force: true } : undefined })
    await fetchData()
  }

  const handleResetDevice = async () => {
    if (!resettingDeviceUser) return
    await api.patch(`/users/${resettingDeviceUser.id}/reset-device`)
    toast.success(`Dispositivo de ${resettingDeviceUser.name} reiniciado correctamente.`)
  }

  const handleImport = async (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    const res = await api.post('/import/inscripciones', formData, {
      params: { role: 'DOCENTE' },
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    await fetchData()
    return res.data
  }

  const handleExport = async () => {
    const params: Record<string, string> = { role: 'DOCENTE' }
    if (debouncedSearch) params.q = debouncedSearch
    if (isUnscoped && sedeFilter) params.sedeId = sedeFilter
    if (pnfFilter) params.pnfId = pnfFilter
    await downloadExportedFile('/export/usuarios', params, 'docentes.xlsx')
  }

  return (
    <div className="space-y-6">
      <ProfessorsTable
        data={users}
        loading={loading}
        onImport={handleImport}
        onExport={handleExport}
        onCreate={() => { setEditingUser(null); setModalOpen(true) }}
        onEdit={(item) => { setEditingUser(item); setModalOpen(true) }}
        onDelete={(item) => setDeletingUser(item)}
        onResetDevice={(item) => setResettingDeviceUser(item)}
        onResetPassword={(item) => setResettingPasswordUser(item)}
        canEdit={canEdit}
        canResetDevice={canResetDevice}
        canDelete={canDelete}
        sedeOptions={sedeOptions}
        sedeFilter={sedeFilter}
        onSedeFilterChange={isUnscoped ? handleSedeFilterChange : undefined}
        pnfOptions={pnfOptions}
        pnfFilter={pnfFilter}
        onPnfFilterChange={handlePnfFilterChange}
        searchQuery={search}
        onSearchQueryChange={setSearch}
        currentPage={page}
        totalPages={meta.totalPages}
        totalItems={meta.total}
        onPageChange={setPage}
        orderBy={orderBy}
        orderDir={orderDir}
        onToggleSort={toggleSort}
      />

      <UserFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onSubmit={editingUser ? handleEdit : handleCreate}
        defaultRole={Role.DOCENTE}
        initialData={editingUser ? { nombres: editingUser.nombres, apellidos: editingUser.apellidos, ci: editingUser.idNumber, email: editingUser.email, sedePnfId: editingUser.sedePnfId } : undefined}
        isEditing={!!editingUser}
      />

      {deletingUser && (
        <ImpactoBorradoModal
          open
          onOpenChange={(v) => { if (!v) setDeletingUser(null) }}
          endpoint="/users"
          itemId={deletingUser.id}
          itemLabel={`al docente "${deletingUser.name}"`}
          onConfirm={handleDelete}
        />
      )}

      <ConfirmDeleteModal
        open={!!resettingDeviceUser}
        onOpenChange={(v) => { if (!v) setResettingDeviceUser(null) }}
        onConfirm={handleResetDevice}
        title="Reiniciar dispositivo"
        description={`Esto permitirá que ${resettingDeviceUser?.name} vuelva a iniciar sesión desde un nuevo dispositivo. ¿Desea continuar?`}
        confirmLabel="Reiniciar"
        loadingLabel="Reiniciando..."
      />

      <ResetPasswordModal
        usuario={resettingPasswordUser ? { id: resettingPasswordUser.id, nombre: resettingPasswordUser.name } : null}
        onClose={() => setResettingPasswordUser(null)}
      />
    </div>
  )
}
