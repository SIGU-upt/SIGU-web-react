import { useState, useCallback, useEffect } from "react"
import { useSearchParams } from "react-router-dom"
import { toast } from "sonner"
import { StudentsTable } from "@/components/tables/students-table"
import { UserFormModal, type UserFormData } from "@/components/forms/user-form-modal"
import { ConfirmDeleteModal } from "@/components/forms/confirm-delete-modal"
import { ImpactoBorradoModal } from "@/components/forms/impacto-borrado-modal"
import api from "@/config/api"
import { normalizarCi } from "@/lib/validators"
import { opcionesDeSede } from "@/lib/opciones-sede"
import { ResetPasswordModal } from "@/components/forms/reset-password-modal"
import { downloadExportedFile } from "@/lib/export"
import { crearEstudiante } from "@/lib/estudiantes"
import { CrearPeriodoRapidoModal } from "@/components/forms/crear-periodo-rapido-modal"
import { getErrorStatus } from "@/lib/errors"
import { useAuth } from "@/contexts/AuthContext"
import { Role, type User, type Trayecto, type SedePnf } from "@/types"

// Fila de la tabla de estudiantes. Conserva nombres y apellidos por separado para editar.
interface StudentRow {
  id: string
  name: string
  nombres: string
  apellidos: string
  initials: string
  idNumber: string
  email: string
  sedePnfId?: string
  trayectoActualId: string
  career: string
  semester: number
  status: string
}

export function StudentsPage() {
  const { user } = useAuth()
  // Preselecciona la búsqueda cuando se llega desde el buscador global
  // (ej. "Estudiantes" del buscador → /estudiantes?q=angel).
  const [searchParams] = useSearchParams()
  const [users, setUsers] = useState<StudentRow[]>([])
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState<StudentRow | null>(null)
  const [deletingUser, setDeletingUser] = useState<StudentRow | null>(null)
  const [resettingDeviceUser, setResettingDeviceUser] = useState<StudentRow | null>(null)
  const [resettingPasswordUser, setResettingPasswordUser] = useState<StudentRow | null>(null)
  const [periodoFaltanteSedePnfId, setPeriodoFaltanteSedePnfId] = useState<string | null>(null)
  const [trayectoOptions, setTrayectoOptions] = useState<Trayecto[]>([])
  const [trayectoFilter, setTrayectoFilter] = useState("")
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
    api.get('/trayectos', { params: { limit: 200 } }).then((res) => {
      const list = res.data.data ?? res.data
      setTrayectoOptions(Array.isArray(list) ? list : [])
    }).catch(() => setTrayectoOptions([]))
    api.get('/sede-pnf', { params: { limit: 200 } }).then((res) => {
      const list = res.data.data ?? res.data
      setSedePnfOptions(Array.isArray(list) ? list : [])
    }).catch(() => setSedePnfOptions([]))
  }, [])

  // Opciones de sede (superadmin y auditor sin sede fija): sedes únicas derivadas de las sede-PNF.
  const sedeOptions = isUnscoped
    ? opcionesDeSede(sedePnfOptions)
    : undefined

  // Opciones de PNF: filtro global por pnfId (deduplicado — ya hay un filtro
  // de sede aparte) — para superadmin/auditor se limitan a la sede elegida; para
  // rector, el servidor ya devuelve solo las sede-PNF de su propia sede (R-3).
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

  // El trayecto se limita al PNF elegido (evita la lista ambigua con trayectos
  // repetidos de todos los PNF). Sin PNF elegido se muestran todos.
  const visibleTrayectoOptions = pnfFilter
    ? trayectoOptions.filter((t) => t.pnfId === pnfFilter)
    : trayectoOptions

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const params: Record<string, string | number> = { role: 'ALUMNO', page, limit: 20, orderBy, orderDir }
      if (debouncedSearch) params.q = debouncedSearch
      if (isUnscoped && sedeFilter) params.sedeId = sedeFilter
      if (pnfFilter) params.pnfId = pnfFilter
      if (trayectoFilter) params.trayectoNumero = trayectoFilter
      const res = await api.get('/users', { params })
      const list = res.data.data ?? res.data
      setUsers((Array.isArray(list) ? list : []).map((u: User): StudentRow => ({
        id: u.id,
        name: u.nombreCompleto,
        // Se conservan por separado para editar: `name` puede partirse mal en
        // un nombre compuesto ("Juan Carlos Pérez Rodríguez" no es "nombre
        // apellido"), y estos dos campos ya llegan correctos desde el servidor.
        nombres: u.nombres,
        apellidos: u.apellidos,
        initials: (u.nombres?.charAt(0) ?? '') + (u.apellidos?.charAt(0) ?? ''),
        idNumber: u.ci,
        email: u.email,
        sedePnfId: u.sedePnfId ?? undefined,
        // ADR-025: la matrícula activa manda; el atributo directo es respaldo.
        trayectoActualId: u.trayectoActualId ?? u.matriculaActiva?.trayecto?.id ?? '',
        career: u.sedePnf?.pnf?.nombre ?? '—',
        semester: u.trayectoActual?.numero ?? u.matriculaActiva?.trayecto?.numero ?? 0,
        status: 'Regular',
      })))
      if (res.data.meta) setMeta(res.data.meta)
    } catch { setUsers([]) }
    finally { setLoading(false) }
  }, [isUnscoped, sedeFilter, pnfFilter, trayectoFilter, page, debouncedSearch, orderBy, orderDir])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  // Al cambiar un nivel del filtro se limpian los niveles inferiores para no dejar
  // combinaciones inconsistentes (ej. un trayecto de otro PNF).
  const handleSedeFilterChange = (value: string) => {
    setSedeFilter(value)
    setPnfFilter("")
    setTrayectoFilter("")
    setPage(1)
  }
  const handlePnfFilterChange = (value: string) => {
    setPnfFilter(value)
    setTrayectoFilter("")
    setPage(1)
  }
  const handleTrayectoFilterChange = (value: string) => {
    setTrayectoFilter(value)
    setPage(1)
  }

  const handleCreate = async (data: UserFormData) => {
    const creado = await crearEstudiante(data, user?.sedePnfId)
    if (creado.periodoFaltanteSedePnfId) setPeriodoFaltanteSedePnfId(creado.periodoFaltanteSedePnfId)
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

    // ADR-025: el trayecto ya no se edita por PATCH /users (la matrícula activa
    // manda). Si cambió, se crea una matrícula nueva — misma mecánica
    // que handleCreate — que sincroniza trayectoActualId del lado del servidor.
    if (data.trayectoId && data.trayectoId !== editingUser.trayectoActualId) {
      const sedePnfId = data.sedePnfId ?? editingUser.sedePnfId
      if (sedePnfId) {
        try {
          const periodoRes = await api.get('/periodos/activo', {
            params: { sedePnfId },
            silentStatuses: [404],
          })
          const periodo = periodoRes.data
          await api.post('/matriculas', {
            alumnoId: editingUser.id,
            sedePnfId,
            trayectoId: data.trayectoId,
            periodoId: periodo.id,
          })
        } catch (err) {
          if (getErrorStatus(err) === 404) {
            toast.warning('Los demás datos se actualizaron, pero no hay un período académico activo para esa sede-PNF, así que el trayecto no cambió.')
            setPeriodoFaltanteSedePnfId(sedePnfId)
          } else {
            toast.warning('Los demás datos se actualizaron, pero no fue posible cambiar el trayecto. Puede intentarlo de nuevo.')
          }
        }
      }
    }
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

  const handleExport = async () => {
    const params: Record<string, string> = { role: 'ALUMNO' }
    if (debouncedSearch) params.q = debouncedSearch
    if (isUnscoped && sedeFilter) params.sedeId = sedeFilter
    if (pnfFilter) params.pnfId = pnfFilter
    if (trayectoFilter) params.trayectoNumero = trayectoFilter
    await downloadExportedFile('/export/usuarios', params, 'estudiantes.xlsx')
  }

  const handleImport = async (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    const res = await api.post('/import/inscripciones', formData, {
      params: { role: 'ALUMNO' },
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    await fetchData()
    return res.data
  }

  return (
    <div className="space-y-6">
      <StudentsTable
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
        trayectoOptions={visibleTrayectoOptions}
        trayectoFilter={trayectoFilter}
        onTrayectoFilterChange={handleTrayectoFilterChange}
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
        defaultRole={Role.ALUMNO}
        initialData={editingUser ? { nombres: editingUser.nombres, apellidos: editingUser.apellidos, ci: editingUser.idNumber, email: editingUser.email, sedePnfId: editingUser.sedePnfId, trayectoId: editingUser.trayectoActualId } : undefined}
        isEditing={!!editingUser}
      />

      {deletingUser && (
        <ImpactoBorradoModal
          open
          onOpenChange={(v) => { if (!v) setDeletingUser(null) }}
          endpoint="/users"
          itemId={deletingUser.id}
          itemLabel={`al estudiante "${deletingUser.name}"`}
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

      <CrearPeriodoRapidoModal
        open={!!periodoFaltanteSedePnfId}
        sedePnfId={periodoFaltanteSedePnfId ?? ''}
        onOpenChange={(v) => { if (!v) setPeriodoFaltanteSedePnfId(null) }}
        onCreated={() => {
          setPeriodoFaltanteSedePnfId(null)
          toast.success('Período creado. Edite al estudiante de nuevo para matricularlo.')
        }}
      />
    </div>
  )
}
