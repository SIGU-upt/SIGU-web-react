import { useState, useEffect, useCallback, Fragment } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Layers, Search, Plus, MoreVertical, Building2, Eye, Pencil, Trash2, TriangleAlert } from "lucide-react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader } from "@/components/ui/page-header"
import { SortableTableHead } from "@/components/ui/sortable-table-head"
import type { SortState } from "@/hooks/use-sortable-data"
import { SeccionFormModal, type SeccionFormData } from "@/components/forms/seccion-form-modal"
import { ImpactoBorradoModal } from "@/components/forms/impacto-borrado-modal"
import { useAuth } from "@/contexts/AuthContext"
import { Role, type Seccion, type SedePnf, type Trayecto, type Turno } from "@/types"
import api from "@/config/api"
import { opcionesDeSede } from "@/lib/opciones-sede"
import { ListSkeleton } from "@/components/ui/table-skeleton"

const TURNO_LABELS: Record<Turno, string> = {
  ENTRESEMANA: "Entre semana",
  NOCHE: "Noche",
  FIN_DE_SEMANA: "Fin de semana",
}

export function SeccionesPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  // Preselecciona la búsqueda cuando se llega desde el buscador global.
  const [searchParams] = useSearchParams()
  const [data, setData] = useState<Seccion[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState(() => searchParams.get('q') ?? "")
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchParams.get('q') ?? "")
  const [total, setTotal] = useState(0)
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Seccion | null>(null)
  const [deleting, setDeleting] = useState<Seccion | null>(null)

  const [sedePnfOptions, setSedePnfOptions] = useState<SedePnf[]>([])
  const [trayectoOptions, setTrayectoOptions] = useState<Trayecto[]>([])
  const [sedeFilter, setSedeFilter] = useState("")
  const [pnfFilter, setPnfFilter] = useState("") // guarda un pnfId (global, no una fila sede-PNF)
  const [trayectoFilter, setTrayectoFilter] = useState("")
  type SeccionSortKey = "codigo" | "trayecto" | "turno"
  const [sort, setSort] = useState<SortState<SeccionSortKey>>({ key: null, direction: "asc" })
  const toggleSort = (key: SeccionSortKey) =>
    setSort((prev) =>
      prev.key === key ? { key, direction: prev.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" },
    )

  const isSuperadmin = user?.role === Role.SUPERADMIN
  const isRector = user?.role === Role.RECTOR
  const canSeeSedeFilter = isSuperadmin
  const canEdit = user ? [Role.SUPERADMIN, Role.RECTOR, Role.COORDINADOR].includes(user.role) : false
  const canDelete = user?.role === Role.SUPERADMIN

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedSearch(search) }, 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    api.get('/sede-pnf', { params: { limit: 200 } }).then((res) => {
      const list = res.data.data ?? res.data
      setSedePnfOptions(Array.isArray(list) ? list : [])
    }).catch(() => setSedePnfOptions([]))
    api.get('/trayectos', { params: { limit: 200 } }).then((res) => {
      const list = res.data.data ?? res.data
      setTrayectoOptions(Array.isArray(list) ? list : [])
    }).catch(() => setTrayectoOptions([]))
  }, [])

  // Opciones de sede (solo superadmin): sedes únicas derivadas de las sede-PNF.
  const sedeOptions = opcionesDeSede(sedePnfOptions).sort((a, b) => a.label.localeCompare(b.label))
  // El PNF es un filtro global (por eso ya hay un filtro de sede aparte): se
  // deduplica por pnfId sin importar en cuántas sedes exista, ordenado
  // alfabéticamente, y el backend lo combina con sedeId si ambos están activos.
  const pnfOptionsForSede = Array.from(
    new Map(
      sedePnfOptions
        .filter((sp) => !sedeFilter || sp.sedeId === sedeFilter)
        .map((sp) => [sp.pnfId, sp.pnf?.nombre ?? sp.pnfId]),
    ).entries(),
  ).map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label))
  const visibleTrayectoOptions = pnfFilter
    ? trayectoOptions.filter((t) => t.pnfId === pnfFilter)
    : trayectoOptions
  // El trayecto se filtra por número, no por fila: un "Trayecto 1" de
  // Informática y uno de Administración son filas distintas en la base de
  // datos, pero para elegir en este select son el mismo concepto — se
  // deduplica por número y el filtro de abajo compara contra ese número, no
  // contra un trayectoId puntual.
  const trayectoNumeroOptions = Array.from(
    new Map(visibleTrayectoOptions.map((t) => [t.numero, t.nombre])).entries(),
  ).sort(([a], [b]) => a - b)

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      // Sin paginación tradicional a propósito: la lista se agrupa por Sede →
      // PNF para resolver la ambigüedad de códigos repetidos entre sedes (ej.
      // "IN21" existe en dos sedes distintas) — partir esa jerarquía a la
      // mitad entre dos páginas sería peor que no paginar, y el volumen real
      // de secciones de una institución cabe cómodo en una sola pantalla.
      const params: Record<string, string | number> = { limit: 200 }
      if (debouncedSearch) params.q = debouncedSearch
      if (canSeeSedeFilter && sedeFilter) params.sedeId = sedeFilter
      if (pnfFilter) params.pnfId = pnfFilter
      else if (!canSeeSedeFilter && user?.sedePnfId) params.sedePnfId = user.sedePnfId
      const res = await api.get('/secciones', { params })
      const list = res.data.data ?? res.data
      setData(Array.isArray(list) ? list : [])
      setTotal(res.data.meta?.total ?? (Array.isArray(list) ? list.length : 0))
    } catch { setData([]) }
    finally { setLoading(false) }
  }, [debouncedSearch, canSeeSedeFilter, sedeFilter, pnfFilter, user?.sedePnfId])

  useEffect(() => { fetchData() }, [fetchData])

  const handleSedeFilterChange = (value: string) => {
    setSedeFilter(value)
    setPnfFilter("")
    setTrayectoFilter("")
  }
  const handlePnfFilterChange = (value: string) => {
    setPnfFilter(value)
    setTrayectoFilter("")
  }

  const handleCreate = async (form: SeccionFormData) => {
    await api.post('/secciones', form)
    await fetchData()
  }

  const handleEdit = async (form: SeccionFormData) => {
    if (!editing) return
    await api.patch(`/secciones/${editing.id}`, form)
    await fetchData()
  }

  const handleDelete = async (force: boolean) => {
    if (!deleting) return
    await api.delete(`/secciones/${deleting.id}`, { params: force ? { force: true } : undefined })
    await fetchData()
  }

  // El filtro de trayecto es client-side (compara número, no id) porque ya
  // se trajo todo con limit:200 arriba — no amerita un viaje al servidor.
  const filteredData = trayectoFilter
    ? data.filter((s) => String(s.trayecto?.numero) === trayectoFilter)
    : data
  const displayTotal = trayectoFilter ? filteredData.length : total
  // El límite fijo de 200 (ver comentario en fetchData) asume que el volumen
  // real cabe en una sola pantalla — esto es la red de seguridad si esa
  // asunción deja de cumplirse: si el servidor reporta más secciones de las
  // que en verdad llegaron, se avisa en vez de mostrar una lista incompleta
  // como si estuviera completa.
  const truncado = !loading && total > data.length

  // Jerarquía Sede → PNF, en el mismo orden en que ya llegan (el backend
  // ordena por código, así que dentro de cada grupo el orden se conserva).
  const sedesUnicas = new Set(filteredData.map((s) => s.sedePnf?.sede?.id).filter(Boolean))
  const pnfsUnicos = new Set(filteredData.map((s) => s.sedePnf?.pnf?.id).filter(Boolean))
  type Grupo = { sedeId: string; sedeNombre: string; pnfId: string; pnfNombre: string; secciones: Seccion[] }
  const grupos: Grupo[] = []
  for (const s of filteredData) {
    const sedeId = s.sedePnf?.sede?.id ?? "—"
    const sedeNombre = s.sedePnf?.sede?.nombre ?? "Sede sin datos"
    const pnfId = s.sedePnf?.pnf?.id ?? "—"
    const pnfNombre = s.sedePnf?.pnf?.nombre ?? "PNF sin datos"
    let grupo = grupos.find((g) => g.sedeId === sedeId && g.pnfId === pnfId)
    if (!grupo) {
      grupo = { sedeId, sedeNombre, pnfId, pnfNombre, secciones: [] }
      grupos.push(grupo)
    }
    grupo.secciones.push(s)
  }

  // Ordenamiento dentro de cada grupo Sede → PNF (comentario de Vercel en
  // /personal-administrativo, extendido aquí): la tabla está agrupada, así
  // que ordenar "toda la lista" no tendría sentido visual — cada grupo se
  // ordena por separado con el mismo criterio elegido, sin mezclar secciones
  // de distintas sedes/PNF entre sí.
  const getSortValue = (s: Seccion, key: SeccionSortKey): string => {
    if (key === "codigo") return s.codigo
    if (key === "trayecto") return s.trayecto?.nombre ?? ""
    return s.turno ? TURNO_LABELS[s.turno] : ""
  }
  if (sort.key) {
    for (const grupo of grupos) {
      grupo.secciones = [...grupo.secciones].sort((a, b) => {
        const va = getSortValue(a, sort.key!)
        const vb = getSortValue(b, sort.key!)
        const cmp = va.localeCompare(vb)
        return sort.direction === "asc" ? cmp : -cmp
      })
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Secciones" subtitle="Gestión de secciones administrativas" icon={<Layers className="h-5 w-5" />} />

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <Badge variant="outline" className="gap-1.5 py-1.5"><Layers className="h-3.5 w-3.5" />{displayTotal} {displayTotal === 1 ? 'sección' : 'secciones'}</Badge>
        <Badge variant="outline" className="gap-1.5 py-1.5"><Building2 className="h-3.5 w-3.5" />{sedesUnicas.size} sede{sedesUnicas.size === 1 ? '' : 's'}</Badge>
        <Badge variant="outline" className="py-1.5">{pnfsUnicos.size} programa{pnfsUnicos.size === 1 ? '' : 's'}</Badge>
      </div>

      {truncado && (
        <div className="flex items-start gap-2 rounded-md border border-amber-700 dark:border-amber-500 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-400">
          <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <span>Mostrando solo las primeras {data.length} de {total} secciones. Use el buscador o los filtros de sede/PNF para acotar el resultado.</span>
        </div>
      )}

      <Card className="shadow-md">
        <CardHeader className="pb-4 space-y-4">
          <div className="flex flex-wrap items-center gap-4 justify-between">
            <div className="relative flex-1 max-w-md" data-tour="secciones-buscar">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input placeholder="Buscar por código..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
            </div>
            {canEdit && (
              <Button className="bg-primary" onClick={() => { setEditing(null); setModalOpen(true) }} data-tour="secciones-crear">
                <Plus className="mr-2 h-4 w-4" /> Nueva Sección
              </Button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-border/50" data-tour="secciones-filtros">
            {canSeeSedeFilter && (
              <Select value={sedeFilter || "__todas"} onValueChange={(v) => handleSedeFilterChange(v === "__todas" ? "" : v)}>
                <SelectTrigger className="w-[200px]"><SelectValue placeholder="Todas las sedes" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__todas">Todas las sedes</SelectItem>
                  {sedeOptions.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            {(isSuperadmin || isRector) && (
              <Select value={pnfFilter || "__todos"} onValueChange={(v) => handlePnfFilterChange(v === "__todos" ? "" : v)}>
                <SelectTrigger className="w-[200px]"><SelectValue placeholder="Todos los PNF" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__todos">Todos los PNF</SelectItem>
                  {pnfOptionsForSede.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={trayectoFilter || "__todos"} onValueChange={(v) => setTrayectoFilter(v === "__todos" ? "" : v)}>
              <SelectTrigger className="w-[200px]"><SelectValue placeholder="Todos los trayectos" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__todos">Todos los trayectos</SelectItem>
                {trayectoNumeroOptions.map(([numero, nombre]) => (
                  <SelectItem key={numero} value={String(numero)}>{nombre}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <ListSkeleton />
          ) : data.length === 0 ? (
            <div className="text-center py-10 text-muted-foreground">No se encontraron secciones.</div>
          ) : (
            <Table data-tour="secciones-tabla">
              <TableHeader>
                <TableRow className="bg-muted">
                  <SortableTableHead sortKey="codigo" sort={sort} onSort={toggleSort} className="font-semibold">Código</SortableTableHead>
                  <SortableTableHead sortKey="trayecto" sort={sort} onSort={toggleSort} className="font-semibold">Trayecto</SortableTableHead>
                  <SortableTableHead sortKey="turno" sort={sort} onSort={toggleSort} className="font-semibold">Turno</SortableTableHead>
                  <TableHead className="font-semibold text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {grupos.map((grupo) => (
                  <Fragment key={`${grupo.sedeId}-${grupo.pnfId}`}>
                    <TableRow className="bg-muted/70 hover:bg-muted/70">
                      <TableCell colSpan={4} className="py-2 text-xs font-semibold uppercase tracking-wide text-primary">
                        {grupo.sedeNombre} · {grupo.pnfNombre}
                        <span className="ml-2 font-normal normal-case text-muted-foreground">
                          ({grupo.secciones.length} {grupo.secciones.length === 1 ? 'sección' : 'secciones'})
                        </span>
                      </TableCell>
                    </TableRow>
                    {grupo.secciones.map((s) => (
                      <TableRow key={s.id} className="cursor-pointer" onClick={() => navigate(`/secciones/${s.id}`)}>
                        <TableCell><Badge variant="secondary" className="font-mono">{s.codigo}</Badge></TableCell>
                        <TableCell className="text-sm text-muted-foreground">{s.trayecto?.nombre ?? s.trayectoId}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">{s.turno ? TURNO_LABELS[s.turno] : "—"}</TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          {canEdit ? (
                            <DropdownMenu>
                              <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Acciones de la sección ${s.codigo}`}><MoreVertical className="h-4 w-4" /></Button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => navigate(`/secciones/${s.id}`)}>
                                  <Eye className="mr-2 h-4 w-4" />
                                  Ver Clases
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => { setEditing(s); setModalOpen(true) }}>
                                  <Pencil className="mr-2 h-4 w-4" />
                                  Editar
                                </DropdownMenuItem>
                                {canDelete && (
                                  <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(s)}>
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
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <SeccionFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onSubmit={editing ? handleEdit : handleCreate}
        initialData={editing ? { codigo: editing.codigo, sedePnfId: editing.sedePnfId, trayectoId: editing.trayectoId, turno: editing.turno ?? "" } : undefined}
        isEditing={!!editing}
      />

      {deleting && (
        <ImpactoBorradoModal
          open
          onOpenChange={(v) => { if (!v) setDeleting(null) }}
          endpoint="/secciones"
          itemId={deleting.id}
          itemLabel={`la sección "${deleting.codigo}"`}
          onConfirm={handleDelete}
        />
      )}
    </div>
  )
}
