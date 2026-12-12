import { useState, useEffect, useCallback } from "react"
import { Shield, Search, Plus, SmartphoneNfc, KeyRound, MoreVertical, Pencil, Trash2, Download } from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PaginationControls } from "@/components/ui/pagination-controls"
import { SortableTableHead } from "@/components/ui/sortable-table-head"
import { useSortableData } from "@/hooks/use-sortable-data"
import { PageHeader } from "@/components/ui/page-header"
import { AdminUserFormModal, type AdminUserFormData } from "@/components/forms/admin-user-form-modal"
import { ConfirmDeleteModal } from "@/components/forms/confirm-delete-modal"
import { ImpactoBorradoModal } from "@/components/forms/impacto-borrado-modal"
import { useAuth } from "@/contexts/AuthContext"
import { Role, type User, type Sede, type SedePnf } from "@/types"
import api from "@/config/api"
import { normalizarCi } from "@/lib/validators"
import { downloadExportedFile } from "@/lib/export"
import { ResetPasswordModal } from "@/components/forms/reset-password-modal"
import { avisarSiCorreoBienvenidaFallo } from "@/lib/avisos-correo"
import { TextoTruncado } from "@/components/ui/texto-truncado"
import { ListSkeleton } from "@/components/ui/table-skeleton"

const ROLE_LABELS: Record<string, string> = {
  [Role.RECTOR]: 'Rector',
  [Role.COORDINADOR]: 'Coordinador',
  [Role.AUDITOR]: 'Auditor',
}

export function PersonalAdministrativoPage() {
  const { user } = useAuth()
  const [data, setData] = useState<User[]>([])
  const [sedes, setSedes] = useState<Sede[]>([])
  const [sedePnfs, setSedePnfs] = useState<SedePnf[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [page, setPage] = useState(1)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [deleting, setDeleting] = useState<User | null>(null)
  const [resettingDevice, setResettingDevice] = useState<User | null>(null)
  const [resettingPassword, setResettingPassword] = useState<User | null>(null)
  const [sedeFilter, setSedeFilter] = useState("")
  const [pnfFilter, setPnfFilter] = useState("") // guarda un pnfId (global, no una fila sede-PNF)
  const [exportando, setExportando] = useState(false)

  const allowedRoles: Role[] = user?.role === Role.SUPERADMIN
    ? [Role.RECTOR, Role.COORDINADOR, Role.AUDITOR]
    : [Role.COORDINADOR, Role.AUDITOR]

  // Igual que en Estudiantes/Docentes: superadmin tiene alcance global (necesita
  // sede + PNF para acotar); rector ya viene escopado a su sede por el backend
  // (GET /sede-pnf y GET /users ya se lo filtran), solo elige PNF dentro de ella.
  const isSuperadmin = user?.role === Role.SUPERADMIN
  const isRector = user?.role === Role.RECTOR

  const canEdit = user ? [Role.SUPERADMIN, Role.RECTOR].includes(user.role) : false
  const canDelete = user?.role === Role.SUPERADMIN
  const canResetDevice = user ? [Role.SUPERADMIN, Role.RECTOR, Role.COORDINADOR].includes(user.role) : false

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search); setPage(1) }, 300)
    return () => clearTimeout(timer)
  }, [search])

  // Opciones de sede (solo superadmin): la lista de sedes ya se carga para mostrar
  // la columna Sede/PNF, se reutiliza para el filtro.
  const sedeOptions = isSuperadmin
    ? sedes.map((s) => ({ id: s.id, label: s.nombre }))
    : undefined

  // Opciones de PNF: filtro global por pnfId (deduplicado, por eso ya hay un
  // filtro de sede aparte) — para superadmin se limitan a la sede elegida;
  // para rector, el servidor ya devuelve solo las sede-PNF de su propia sede.
  const pnfOptions =
    isSuperadmin || isRector
      ? Array.from(
          new Map(
            sedePnfs
              .filter((sp) => !isSuperadmin || !sedeFilter || sp.sedeId === sedeFilter)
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
      // El límite máximo del backend es 200; como se combinan varios roles a la vez
      // (rector/coordinador/auditor son listas acotadas), se pagina el resultado
      // combinado en el cliente en vez de fusionar meta.total de cada rol por separado.
      const extraParams: Record<string, string> = {}
      if (debouncedSearch) extraParams.q = debouncedSearch
      if (isSuperadmin && sedeFilter) extraParams.sedeId = sedeFilter
      if (pnfFilter) extraParams.pnfId = pnfFilter
      const [usersResults, sedesRes, sedePnfRes] = await Promise.all([
        Promise.all(allowedRoles.map((role) => api.get('/users', {
          params: { role, limit: 200, ...extraParams },
        }))),
        api.get('/sedes'),
        api.get('/sede-pnf', { params: { limit: 200 } }),
      ])
      const combined = usersResults.flatMap((res) => {
        const list = res.data.data ?? res.data
        return Array.isArray(list) ? list : []
      })
      setData(combined)
      const sedesList = sedesRes.data.data ?? sedesRes.data
      setSedes(Array.isArray(sedesList) ? sedesList : [])
      const sedePnfList = sedePnfRes.data.data ?? sedePnfRes.data
      setSedePnfs(Array.isArray(sedePnfList) ? sedePnfList : [])
    } catch {
      setData([])
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.role, debouncedSearch, isSuperadmin, sedeFilter, pnfFilter])

  useEffect(() => { fetchData() }, [fetchData])

  const handleCreate = async (form: AdminUserFormData) => {
    const res = await api.post('/users', form)
    avisarSiCorreoBienvenidaFallo(res.data)
    await fetchData()
  }

  const handleEdit = async (form: AdminUserFormData) => {
    if (!editing) return
    const payload: Partial<AdminUserFormData> = {}
    if (form.nombres) payload.nombres = form.nombres
    if (form.apellidos) payload.apellidos = form.apellidos
    if (form.email) payload.email = form.email
    if (form.sedeActualId) payload.sedeActualId = form.sedeActualId
    if (form.sedePnfId) payload.sedePnfId = form.sedePnfId
    // Solo el superadmin puede cambiar la cédula (el API lo exige). Se envía normalizada si
    // difiere de la guardada: así se corrige una cédula que quedó sin el prefijo V-.
    if (user?.role === Role.SUPERADMIN && form.ci) {
      const ci = normalizarCi(form.ci)
      if (ci !== editing.ci) payload.ci = ci
    }
    await api.patch(`/users/${editing.id}`, payload)
    await fetchData()
  }

  const handleDelete = async (force: boolean) => {
    if (!deleting) return
    await api.delete(`/users/${deleting.id}`, { params: force ? { force: true } : undefined })
    await fetchData()
  }

  // Mismo endpoint que Estudiantes/Docentes (/export/usuarios) — a diferencia
  // de esas pantallas, acá se combinan varios roles a la vez (rector +
  // coordinador + auditor), así que `role` se manda repetido en vez de uno
  // solo (el backend ya lo admite: ver PR de "Personal Administrativo sin
  // exportar", hallazgo §11.4).
  const handleExport = async () => {
    setExportando(true)
    try {
      const params: Record<string, string | string[]> = { role: allowedRoles }
      if (debouncedSearch) params.q = debouncedSearch
      if (isSuperadmin && sedeFilter) params.sedeId = sedeFilter
      if (pnfFilter) params.pnfId = pnfFilter
      await downloadExportedFile('/export/usuarios', params, 'personal-administrativo.xlsx')
    } finally {
      setExportando(false)
    }
  }

  const handleResetDevice = async () => {
    if (!resettingDevice) return
    await api.patch(`/users/${resettingDevice.id}/reset-device`)
    toast.success(`Dispositivo de ${resettingDevice.nombreCompleto} reiniciado correctamente.`)
  }

  const sedeNombre = (id: string | null) => sedes.find((s) => s.id === id)?.nombre ?? '—'
  // Un rector ya sabe a qué sede pertenece (todas las filas que ve son de la
  // suya): repetirla en cada fila es ruido, así que solo se agrega para
  // superadmin, que sí mira varias sedes a la vez.
  const sedePnfLabel = (id: string | null) => {
    const sp = sedePnfs.find((s) => s.id === id)
    if (!sp) return '—'
    return isRector ? sp.pnf?.nombre ?? '—' : `${sp.pnf?.nombre ?? ''} — ${sp.sede?.nombre ?? ''}`
  }

  const { sorted, sort, toggleSort } = useSortableData<User, 'nombre' | 'ci' | 'rol' | 'sedePnf'>(data, (u, key) => {
    if (key === 'nombre') return u.nombreCompleto
    if (key === 'ci') return u.ci
    if (key === 'rol') return ROLE_LABELS[u.role] ?? u.role
    return u.role === Role.RECTOR ? sedeNombre(u.sedeActualId) : sedePnfLabel(u.sedePnfId)
  })

  const perPage = 10
  const totalPages = Math.ceil(sorted.length / perPage)
  const start = (page - 1) * perPage
  const paginated = sorted.slice(start, start + perPage)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Personal Administrativo"
        subtitle={
          // Un RECTOR solo puede gestionar coordinadores y auditores de su
          // propia sede (nunca otros rectores) — el subtítulo genérico de
          // SUPERADMIN sugería lo contrario aunque la lista ya lo respetaba.
          user?.role === Role.RECTOR
            ? "Gestión de coordinadores y auditores de su sede"
            : "Gestión de rectores, coordinadores y auditores"
        }
        icon={<Shield className="h-5 w-5" />}
      />
      <Card className="shadow-md">
        <CardHeader className="pb-4">
          <div className="flex flex-wrap items-center gap-4 justify-between">
            <div className="flex flex-wrap items-center gap-3 flex-1" data-tour="personal-filtros">
              <div className="relative flex-1 max-w-md">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input placeholder="Buscar por nombre, cédula o email..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
              </div>
              {sedeOptions && (
                <Select value={sedeFilter || "__all__"} onValueChange={(v) => handleSedeFilterChange(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="w-56"><SelectValue placeholder="Sede" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">Todas las sedes</SelectItem>
                    {sedeOptions.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {pnfOptions && (
                <Select value={pnfFilter || "__all__"} onValueChange={(v) => handlePnfFilterChange(v === "__all__" ? "" : v)}>
                  <SelectTrigger className="w-56"><SelectValue placeholder="PNF" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">Todos los PNF</SelectItem>
                    {pnfOptions.map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={handleExport} disabled={exportando || data.length === 0}>
                <Download className="mr-2 h-4 w-4" />
                {exportando ? 'Exportando...' : 'Exportar'}
              </Button>
              {canEdit && (
                <Button className="bg-primary" data-tour="personal-nuevo" onClick={() => { setEditing(null); setModalOpen(true) }}>
                  <Plus className="mr-2 h-4 w-4" /> Nuevo
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <ListSkeleton />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted">
                    <SortableTableHead sortKey="nombre" sort={sort} onSort={toggleSort} className="font-semibold">Nombre</SortableTableHead>
                    <SortableTableHead sortKey="ci" sort={sort} onSort={toggleSort} className="font-semibold">Cédula</SortableTableHead>
                    <SortableTableHead sortKey="rol" sort={sort} onSort={toggleSort} className="font-semibold">Rol</SortableTableHead>
                    <SortableTableHead sortKey="sedePnf" sort={sort} onSort={toggleSort} className="font-semibold">{isRector ? 'PNF' : 'Sede/PNF'}</SortableTableHead>
                    <TableHead className="font-semibold text-right">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginated.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell><TextoTruncado texto={u.nombreCompleto} /></TableCell>
                      <TableCell className="text-sm text-muted-foreground">{u.ci}</TableCell>
                      <TableCell><Badge variant="secondary">{ROLE_LABELS[u.role] ?? u.role}</Badge></TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {u.role === Role.RECTOR ? sedeNombre(u.sedeActualId) : u.role === Role.COORDINADOR ? sedePnfLabel(u.sedePnfId) : '—'}
                      </TableCell>
                      <TableCell className="text-right">
                        {canEdit || canResetDevice ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Más acciones"><MoreVertical className="h-4 w-4" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {canEdit && (
                                <DropdownMenuItem onClick={() => { setEditing(u); setModalOpen(true) }}>
                                  <Pencil className="mr-2 h-4 w-4" />
                                  Editar
                                </DropdownMenuItem>
                              )}
                              {canResetDevice && (
                                <DropdownMenuItem onClick={() => setResettingDevice(u)}>
                                  <SmartphoneNfc className="mr-2 h-4 w-4" />
                                  Reiniciar Dispositivo
                                </DropdownMenuItem>
                              )}
                              {canResetDevice && (
                                <DropdownMenuItem onClick={() => setResettingPassword(u)}>
                                  <KeyRound className="mr-2 h-4 w-4" />
                                  Generar contraseña temporal
                                </DropdownMenuItem>
                              )}
                              {canDelete && (
                                <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(u)}>
                                  <Trash2 className="mr-2 h-4 w-4" />
                                  Deshabilitar
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          <span className="text-xs text-muted-foreground">Solo lectura</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <PaginationControls currentPage={page} totalPages={totalPages} totalItems={data.length} startIndex={start} endIndex={start + perPage} onPageChange={setPage} label="registros" />
            </>
          )}
        </CardContent>
      </Card>

      <AdminUserFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onSubmit={editing ? handleEdit : handleCreate}
        allowedRoles={allowedRoles}
        initialData={editing ? {
          nombres: editing.nombres,
          apellidos: editing.apellidos,
          ci: editing.ci,
          email: editing.email,
          role: editing.role,
          sedeActualId: editing.sedeActualId ?? undefined,
          sedePnfId: editing.sedePnfId ?? undefined,
        } : undefined}
        isEditing={!!editing}
      />

      {deleting && (
        <ImpactoBorradoModal
          open
          onOpenChange={(v) => { if (!v) setDeleting(null) }}
          endpoint="/users"
          itemId={deleting.id}
          itemLabel={`al usuario "${deleting.nombreCompleto}"`}
          onConfirm={handleDelete}
        />
      )}

      <ConfirmDeleteModal
        open={!!resettingDevice}
        onOpenChange={(v) => { if (!v) setResettingDevice(null) }}
        onConfirm={handleResetDevice}
        title="Reiniciar dispositivo"
        description={`Esto permitirá que ${resettingDevice?.nombreCompleto} vuelva a iniciar sesión desde un nuevo dispositivo. ¿Desea continuar?`}
        confirmLabel="Reiniciar"
        loadingLabel="Reiniciando..."
      />

      <ResetPasswordModal
        usuario={resettingPassword ? { id: resettingPassword.id, nombre: resettingPassword.nombreCompleto } : null}
        onClose={() => setResettingPassword(null)}
      />
    </div>
  )
}
