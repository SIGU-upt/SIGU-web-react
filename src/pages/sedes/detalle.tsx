import { useState, useEffect, useCallback } from "react"
import { useParams, useNavigate, Link } from "react-router-dom"
import { ArrowLeft, Building, BookOpen, Users, GraduationCap, Layers, Plus } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PageHeader } from "@/components/ui/page-header"
import { PaginationControls } from "@/components/ui/pagination-controls"
import { Role, type Sede, type SedePnf, type Seccion, type User } from "@/types"
import { VincularPnfModal } from "@/components/forms/vincular-pnf-modal"
import { useAuth } from "@/contexts/AuthContext"
import { useBreadcrumbContext } from "@/contexts/BreadcrumbContext"
import api from "@/config/api"
import { TextoTruncado } from "@/components/ui/texto-truncado"
import { ListSkeleton } from "@/components/ui/table-skeleton"
import { DetailPageSkeleton } from "@/components/ui/detail-page-skeleton"

export function SedeDetallePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { setLabel } = useBreadcrumbContext()

  const [sede, setSede] = useState<Sede | null>(null)
  const [sedePnfs, setSedePnfs] = useState<SedePnf[]>([])
  const [secciones, setSecciones] = useState<Seccion[]>([])
  const [docentes, setDocentes] = useState<User[]>([])
  const [docentesMeta, setDocentesMeta] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 })
  const [docentesPage, setDocentesPage] = useState(1)
  const [docentesLoading, setDocentesLoading] = useState(true)
  const [alumnos, setAlumnos] = useState<User[]>([])
  const [alumnosMeta, setAlumnosMeta] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 })
  const [alumnosPage, setAlumnosPage] = useState(1)
  const [alumnosLoading, setAlumnosLoading] = useState(true)
  const [loading, setLoading] = useState(true)
  const [vinculando, setVinculando] = useState(false)
  const { user } = useAuth()
  // POST /sede-pnf solo lo permite el API a SUPERADMIN y RECTOR.
  const puedeVincular = user ? [Role.SUPERADMIN, Role.RECTOR].includes(user.role) : false

  useEffect(() => {
    if (id && sede) setLabel(`/sedes/${id}`, sede.nombre)
  }, [id, sede, setLabel])

  const fetchData = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const [sedeRes, sedePnfRes, seccionesRes] = await Promise.all([
        api.get(`/sedes/${id}`),
        api.get('/sede-pnf', { params: { sedeId: id, limit: 200 } }),
        api.get('/secciones', { params: { sedeId: id, limit: 200 } }),
      ])
      setSede(sedeRes.data)
      setSedePnfs(sedePnfRes.data.data ?? sedePnfRes.data ?? [])
      setSecciones(seccionesRes.data.data ?? seccionesRes.data ?? [])
    } catch {
      setSede(null)
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { fetchData() }, [fetchData])

  // Separado de fetchData a propósito (mismo motivo que fetchAlumnos): antes
  // pedía los docentes con un límite fijo de 200 sin paginar — si una sede
  // llegaba a tener más, los que sobraban no aparecían en ningún lado, sin
  // aviso. Ahora pagina igual que Alumnos.
  const fetchDocentes = useCallback(async () => {
    if (!id) return
    setDocentesLoading(true)
    try {
      const docentesRes = await api.get('/users', { params: { role: 'DOCENTE', sedeId: id, page: docentesPage, limit: 20 } })
      setDocentes(docentesRes.data.data ?? [])
      if (docentesRes.data.meta) setDocentesMeta(docentesRes.data.meta)
    } catch {
      setDocentes([])
    } finally {
      setDocentesLoading(false)
    }
  }, [id, docentesPage])

  useEffect(() => { fetchDocentes() }, [fetchDocentes])

  // Separado de fetchData a propósito: antes paginar Alumnos volvía a pedir
  // sede/sede-PNF/secciones/docentes y desmontaba toda la pantalla mientras
  // cargaba (mismo gate de loading para todo). Ahora solo esta tabla muestra
  // "Cargando..." y el resto de la pantalla queda montado.
  const fetchAlumnos = useCallback(async () => {
    if (!id) return
    setAlumnosLoading(true)
    try {
      const alumnosRes = await api.get('/users', { params: { role: 'ALUMNO', sedeId: id, page: alumnosPage, limit: 20 } })
      setAlumnos(alumnosRes.data.data ?? [])
      if (alumnosRes.data.meta) setAlumnosMeta(alumnosRes.data.meta)
    } catch {
      setAlumnos([])
    } finally {
      setAlumnosLoading(false)
    }
  }, [id, alumnosPage])

  useEffect(() => { fetchAlumnos() }, [fetchAlumnos])

  if (loading) {
    return <DetailPageSkeleton />
  }

  if (!sede) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" onClick={() => navigate('/configuracion')} className="-ml-2">
          <ArrowLeft className="mr-2 h-4 w-4" /> Volver
        </Button>
        <div className="text-center py-10 text-muted-foreground">Sede no encontrada.</div>
      </div>
    )
  }

  const seccionesPorPnf = new Map<string, Seccion[]>()
  for (const s of secciones) {
    seccionesPorPnf.set(s.sedePnfId, [...(seccionesPorPnf.get(s.sedePnfId) ?? []), s])
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => navigate('/configuracion')} className="-ml-2">
        <ArrowLeft className="mr-2 h-4 w-4" /> Volver a Configuración
      </Button>

      <PageHeader title={sede.nombre} subtitle={sede.ubicacion} icon={<Building className="h-5 w-5" />} />

      <Card className="shadow-md">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <CardTitle className="flex items-center gap-2 text-lg"><BookOpen className="h-5 w-5" /> PNF ofrecidos ({sedePnfs.length})</CardTitle>
          {puedeVincular && (
            <Button variant="outline" size="sm" onClick={() => setVinculando(true)}>
              <Plus className="mr-2 h-4 w-4" /> Vincular PNF
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {sedePnfs.length === 0 ? (
            <p className="text-center py-4 text-sm text-muted-foreground">Esta sede todavía no ofrece ningún PNF.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow><TableHead>PNF</TableHead><TableHead>Secciones</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {sedePnfs.map((sp) => (
                  <TableRow key={sp.id}>
                    <TableCell>
                      <Link to={`/pnfs/${sp.pnfId}`} className="hover:underline flex items-center gap-2">
                        {sp.pnf?.nombre ?? sp.pnfId}
                        <Badge variant="secondary" className="font-mono">{sp.pnf?.codigo}</Badge>
                      </Link>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{(seccionesPorPnf.get(sp.id) ?? []).length}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-md">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg"><Layers className="h-5 w-5" /> Secciones ({secciones.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {secciones.length === 0 ? (
            <p className="text-center py-4 text-sm text-muted-foreground">Sin secciones en esta sede.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {secciones.map((s) => (
                <Link key={s.id} to={`/secciones/${s.id}`}>
                  <Badge variant="outline" className="cursor-pointer hover:bg-muted/70">{s.codigo}</Badge>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-md">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg"><Users className="h-5 w-5" /> Docentes ({docentesMeta.total})</CardTitle>
        </CardHeader>
        <CardContent>
          {docentesLoading ? (
            <ListSkeleton rows={3} />
          ) : docentes.length === 0 ? (
            <p className="text-center py-4 text-sm text-muted-foreground">Sin docentes en esta sede.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Nombre</TableHead><TableHead>Cédula</TableHead><TableHead>Email</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {docentes.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell><TextoTruncado texto={d.nombreCompleto} /></TableCell>
                      <TableCell className="text-sm text-muted-foreground">{d.ci}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{d.email}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <PaginationControls
                currentPage={docentesMeta.page}
                totalPages={docentesMeta.totalPages}
                totalItems={docentesMeta.total}
                startIndex={(docentesMeta.page - 1) * docentesMeta.limit}
                endIndex={(docentesMeta.page - 1) * docentesMeta.limit + docentes.length}
                onPageChange={setDocentesPage}
                label="docentes"
              />
            </>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-md">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg"><GraduationCap className="h-5 w-5" /> Alumnos ({alumnosMeta.total})</CardTitle>
        </CardHeader>
        <CardContent>
          {alumnosLoading ? (
            <ListSkeleton rows={3} />
          ) : alumnos.length === 0 ? (
            <p className="text-center py-4 text-sm text-muted-foreground">Sin alumnos en esta sede.</p>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow><TableHead>Nombre</TableHead><TableHead>Cédula</TableHead><TableHead>Sede-PNF</TableHead></TableRow>
                </TableHeader>
                <TableBody>
                  {alumnos.map((a) => (
                    <TableRow key={a.id}>
                      <TableCell><TextoTruncado texto={a.nombreCompleto} /></TableCell>
                      <TableCell className="text-sm text-muted-foreground">{a.ci}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{a.sedePnf?.pnf?.nombre ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              <PaginationControls
                currentPage={alumnosMeta.page}
                totalPages={alumnosMeta.totalPages}
                totalItems={alumnosMeta.total}
                startIndex={(alumnosMeta.page - 1) * alumnosMeta.limit}
                endIndex={(alumnosMeta.page - 1) * alumnosMeta.limit + alumnos.length}
                onPageChange={setAlumnosPage}
                label="alumnos"
              />
            </>
          )}
        </CardContent>
      </Card>

      <VincularPnfModal
        open={vinculando}
        onOpenChange={setVinculando}
        sedeId={sede.id}
        sedeNombre={sede.nombre}
        pnfIdsVinculados={sedePnfs.map((sp) => sp.pnfId)}
        onDone={fetchData}
      />
    </div>
  )
}
