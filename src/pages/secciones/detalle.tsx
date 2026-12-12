import { useState, useEffect, useCallback, useMemo } from "react"
import { useParams, useNavigate } from "react-router-dom"
import { toast } from "sonner"
import { ArrowLeft, Layers, Plus, Users, UserPlus, CalendarOff, MoreVertical, Pencil, Trash2 } from "lucide-react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog"
import { PageHeader } from "@/components/ui/page-header"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { ClaseFormModal, type ClaseFormData } from "@/components/forms/clase-form-modal"
import { InscripcionIndividualModal } from "@/components/forms/inscripcion-individual-modal"
import { RepartoGrupoModal } from "@/components/forms/reparto-grupo-modal"
import { ImpactoBorradoModal } from "@/components/forms/impacto-borrado-modal"
import { CrearPeriodoRapidoModal } from "@/components/forms/crear-periodo-rapido-modal"
import { DetailPageSkeleton } from "@/components/ui/detail-page-skeleton"
import { ImportModal } from "@/components/dashboard/import-modal"
import { WeeklyScheduleGrid, type ScheduleGridEntry } from "@/components/schedule/weekly-schedule-grid"
import { useAuth } from "@/contexts/AuthContext"
import { useBreadcrumbContext } from "@/contexts/BreadcrumbContext"
import { getErrorMessage, getErrorStatus } from "@/lib/errors"
import { Role, type Seccion, type Clase, type PeriodoAcademico, type AlumnoCohorte, type Inscripcion, type ClaseSuspendida } from "@/types"
import api from "@/config/api"
import { downloadExportedFile } from "@/lib/export"
import { TextoTruncado } from "@/components/ui/texto-truncado"

interface InscripcionMasivaResponse {
  procesados: number
  alumnosEncontrados: number
  inscritos: number
  yaInscritas: number
  errores: { claseId: string; alumnoId: string; motivo: string }[]
}

const DIA_LABEL: Record<string, string> = {
  LUNES: 'Lunes', MARTES: 'Martes', MIERCOLES: 'Miércoles', JUEVES: 'Jueves', VIERNES: 'Viernes', SABADO: 'Sábado', DOMINGO: 'Domingo',
}

export function SeccionDetallePage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { setLabel } = useBreadcrumbContext()

  const [seccion, setSeccion] = useState<Seccion | null>(null)

  useEffect(() => {
    if (id && seccion) setLabel(`/secciones/${id}`, `Sección ${seccion.codigo}`)
  }, [id, seccion, setLabel])

  const [clases, setClases] = useState<Clase[]>([])
  // Todas las clases del mismo trayecto+sede-PNF (no solo las de esta Sección) —
  // una materia puede tener sus grupos partidos entre Secciones hermanas (ej.
  // "Programación I" Grupo A en esta Sección y Grupo B en otra), y la inscripción
  // masiva apunta al mismo pool de alumnos sin importar desde cuál se dispare.
  // Se usa solo para calcular ambigüedad (ver gruposPorMateriaTrayecto) — la
  // lista de Clases de esta pantalla sigue mostrando solo `clases`.
  const [clasesDelTrayecto, setClasesDelTrayecto] = useState<Clase[]>([])
  const [matricula, setMatricula] = useState<AlumnoCohorte[]>([])
  const [inscripcionesPorClase, setInscripcionesPorClase] = useState<Record<string, Inscripcion[]>>({})
  const [suspensionesPorClase, setSuspensionesPorClase] = useState<Record<string, ClaseSuspendida[]>>({})
  const [periodoActivo, setPeriodoActivo] = useState<PeriodoAcademico | null>(null)
  const [crearPeriodoOpen, setCrearPeriodoOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [modalOpen, setModalOpen] = useState(false)
  const [individualModalOpen, setIndividualModalOpen] = useState(false)
  const [editing, setEditing] = useState<Clase | null>(null)
  const [deleting, setDeleting] = useState<Clase | null>(null)
  const [inscribiendo, setInscribiendo] = useState(false)
  const [resultado, setResultado] = useState<InscripcionMasivaResponse | null>(null)
  const [repartoGrupos, setRepartoGrupos] = useState<[{ claseId: string; nombreGrupo: string }, { claseId: string; nombreGrupo: string }] | null>(null)
  const [suspendingClase, setSuspendingClase] = useState<Clase | null>(null)
  const [suspendFecha, setSuspendFecha] = useState("")
  const [suspendMotivo, setSuspendMotivo] = useState("")
  const [suspending, setSuspending] = useState(false)
  const [confirmingInscripcionMasiva, setConfirmingInscripcionMasiva] = useState(false)

  const canEdit = user ? [Role.SUPERADMIN, Role.RECTOR, Role.COORDINADOR].includes(user.role) : false
  // Dos permisos distintos que antes compartían la misma bandera: desinscribir
  // un alumno (DELETE /inscripciones/:id) ya admite COORDINADOR en el backend
  // desde que ese rol puede gestionar sus propias secciones, pero eliminar la
  // Clase entera (DELETE /clases/:id) sigue siendo solo de SUPERADMIN.
  const canUnenroll = user ? [Role.SUPERADMIN, Role.RECTOR, Role.COORDINADOR].includes(user.role) : false
  const canDeleteClase = user?.role === Role.SUPERADMIN

  // NOTA: /inscripciones solo admite filtrar por un único claseId a la vez
  // (no acepta una lista de claseId ni un filtro por seccionId — ver
  // inscripciones.controller.ts / inscripciones.service.ts, ALLOWED_FILTERS),
  // así que sigue haciendo una llamada por cada clase de la sección. No se
  // agrega aquí un filtro que el backend no soporta.
  const fetchInscripcionesYSuspensiones = useCallback(async (clasesArr: Clase[]) => {
    const [inscripcionesRes, suspensionesRes] = await Promise.all([
      Promise.all(clasesArr.map((c) => api.get('/inscripciones', { params: { claseId: c.id } }))),
      Promise.all(clasesArr.map((c) => api.get(`/clases/${c.id}/suspensiones`))),
    ])

    const inscripcionesMap: Record<string, Inscripcion[]> = {}
    clasesArr.forEach((c, i) => {
      const list = inscripcionesRes[i].data.data ?? inscripcionesRes[i].data
      inscripcionesMap[c.id] = Array.isArray(list) ? list : []
    })
    setInscripcionesPorClase(inscripcionesMap)

    const suspensionesMap: Record<string, ClaseSuspendida[]> = {}
    clasesArr.forEach((c, i) => {
      const list = suspensionesRes[i].data.data ?? suspensionesRes[i].data
      suspensionesMap[c.id] = Array.isArray(list) ? list : []
    })
    setSuspensionesPorClase(suspensionesMap)
  }, [])

  // Re-carga solo la lista de clases de la sección (y sus inscripciones/
  // suspensiones), sin volver a pedir sección/matrícula/período — usada tras
  // crear, editar o eliminar una clase, que son las únicas mutaciones que
  // cambian la lista de clases en sí.
  const refreshClases = useCallback(async () => {
    if (!id) return
    const clasesRes = await api.get('/clases', { params: { seccionId: id } })
    const clasesList: Clase[] = clasesRes.data.data ?? clasesRes.data
    const clasesArr = Array.isArray(clasesList) ? clasesList : []
    setClases(clasesArr)
    await fetchInscripcionesYSuspensiones(clasesArr)
    if (seccion) {
      const trayectoRes = await api.get('/clases', { params: { trayectoId: seccion.trayectoId, sedePnfId: seccion.sedePnfId } })
      const trayectoList: Clase[] = trayectoRes.data.data ?? trayectoRes.data
      setClasesDelTrayecto(Array.isArray(trayectoList) ? trayectoList : [])
    }
  }, [id, fetchInscripcionesYSuspensiones, seccion])

  const fetchData = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const [seccionRes, clasesRes] = await Promise.all([
        api.get(`/secciones/${id}`),
        api.get('/clases', { params: { seccionId: id } }),
      ])
      const seccionData: Seccion = seccionRes.data
      setSeccion(seccionData)
      const clasesList: Clase[] = clasesRes.data.data ?? clasesRes.data
      const clasesArr = Array.isArray(clasesList) ? clasesList : []
      setClases(clasesArr)

      const [matriculaRes, trayectoRes] = await Promise.all([
        api.get('/matriculas', { params: { sedePnfId: seccionData.sedePnfId, trayectoId: seccionData.trayectoId, activa: true } }),
        api.get('/clases', { params: { trayectoId: seccionData.trayectoId, sedePnfId: seccionData.sedePnfId } }),
        fetchInscripcionesYSuspensiones(clasesArr),
      ])

      const matriculaList = matriculaRes.data.data ?? matriculaRes.data
      setMatricula(Array.isArray(matriculaList) ? matriculaList : [])
      const trayectoList: Clase[] = trayectoRes.data.data ?? trayectoRes.data
      setClasesDelTrayecto(Array.isArray(trayectoList) ? trayectoList : [])

      // Llamada aislada: un 404 de "sin período activo" es un caso válido (2 de 3
      // sede-PNF no tienen ninguno) y no debe tumbar el resto de la sección.
      try {
        const periodoRes = await api.get('/periodos/activo', { params: { sedePnfId: seccionData.sedePnfId } })
        const periodo: PeriodoAcademico = periodoRes.data
        setPeriodoActivo(periodo)
        periodo.advertencias?.forEach((a) => toast.warning(a))
      } catch (periodoErr) {
        setPeriodoActivo(null)
        if (getErrorStatus(periodoErr) !== 404) {
          toast.error('No se pudo cargar el período académico activo.')
        }
      }
    } catch {
      setSeccion(null)
      setClases([])
      setClasesDelTrayecto([])
      setMatricula([])
      setPeriodoActivo(null)
    } finally {
      setLoading(false)
    }
  }, [id, fetchInscripcionesYSuspensiones])

  useEffect(() => { fetchData() }, [fetchData])

  const gruposPorMateria = useMemo(() => {
    const map = new Map<string, Clase[]>()
    for (const c of clases) {
      map.set(c.ucId, [...(map.get(c.ucId) ?? []), c])
    }
    return Array.from(map.values())
  }, [clases])

  // Igual que gruposPorMateria pero sobre TODO el trayecto+sede-PNF, no solo
  // esta Sección — una materia con grupos partidos entre Secciones hermanas
  // (mismo ucId, seccionId distinto) solo se detecta como ambigua mirando más
  // allá de esta Sección. gruposPorMateria sigue intacto para las Cards de
  // Clases de más abajo, que sí deben mostrar solo lo de esta Sección.
  const gruposPorMateriaTrayecto = useMemo(() => {
    const map = new Map<string, Clase[]>()
    for (const c of clasesDelTrayecto) {
      map.set(c.ucId, [...(map.get(c.ucId) ?? []), c])
    }
    return Array.from(map.values())
  }, [clasesDelTrayecto])

  const claseIdsSinAmbiguedad = useMemo(
    () => gruposPorMateriaTrayecto.filter((g) => g.length === 1).map((g) => g[0].id),
    [gruposPorMateriaTrayecto],
  )
  const materiasConSubgrupos = useMemo(
    () => gruposPorMateriaTrayecto.filter((g) => g.length > 1),
    [gruposPorMateriaTrayecto],
  )
  // Sin esto había que sumar a mano la columna "Inscritos" de cada grupo de
  // cada materia para saber cuántos de la matrícula ya están matriculados.
  const nadaQueInscribirMasivamente = claseIdsSinAmbiguedad.length === 0 && gruposPorMateria.length > 0

  // Cuenta en cuántas clases de la sección está inscrito cada alumno, para mostrar
  // el estado de inscripción en la tabla de la matrícula (antes no había forma de saber
  // si un alumno estaba o no inscrito con solo mirar la tabla).
  const clasesInscritasPorAlumno = useMemo(() => {
    const map = new Map<string, number>()
    Object.values(inscripcionesPorClase).forEach((list) => {
      list.forEach((ins) => {
        map.set(ins.alumnoId, (map.get(ins.alumnoId) ?? 0) + 1)
      })
    })
    return map
  }, [inscripcionesPorClase])

  const inscritosCount = useMemo(
    () => matricula.filter((ac) => (clasesInscritasPorAlumno.get(ac.alumnoId) ?? 0) > 0).length,
    [matricula, clasesInscritasPorAlumno],
  )
  const sinInscribirCount = matricula.length - inscritosCount

  const scheduleEntries = useMemo<ScheduleGridEntry[]>(
    () =>
      clases
        .filter((c) => c.diaSemana && c.horaInicio && c.horaFin)
        .map((c) => ({
          id: c.id,
          diaSemana: c.diaSemana as string,
          horaInicio: c.horaInicio as string,
          horaFin: c.horaFin as string,
          materia: c.unidadCurricular?.nombre ?? 'Materia',
          docente: c.docente?.nombreCompleto,
          grupo: c.nombreGrupo,
          aula: c.aula,
        })),
    [clases],
  )

  // `grupos` trae 1 elemento normalmente, o 2 cuando se activó "Dividir en
  // grupos" en el modal — ambos se crean con POST /clases secuenciales (no
  // hace falta un endpoint nuevo: nombreGrupo ya es texto libre). Si el
  // segundo falla después de crear el primero, se refresca igual (el primero
  // sí quedó creado) y se avisa qué faltó, en vez de perder ese dato en un
  // error genérico.
  const handleCreate = async (grupos: ClaseFormData[]) => {
    const creadas: Clase[] = []
    try {
      for (const g of grupos) {
        const res = await api.post('/clases', { ...g, seccionId: id })
        creadas.push(res.data)
      }
    } catch (err) {
      if (creadas.length > 0) await refreshClases()
      if (grupos.length === 2 && creadas.length === 1) {
        throw new Error(`Se creó el grupo "${creadas[0].nombreGrupo}", pero no se pudo crear el segundo: ${getErrorMessage(err, 'error desconocido')}`)
      }
      throw err
    }
    await refreshClases()
    if (creadas.length === 2) {
      setRepartoGrupos([
        { claseId: creadas[0].id, nombreGrupo: creadas[0].nombreGrupo },
        { claseId: creadas[1].id, nombreGrupo: creadas[1].nombreGrupo },
      ])
    }
  }

  const handleEdit = async (grupos: ClaseFormData[]) => {
    if (!editing) return
    await api.patch(`/clases/${editing.id}`, grupos[0])
    await refreshClases()
  }

  const handleRepartoSubmit = async (alumnoId: string, claseId: string) => {
    const res = await api.post('/inscripciones/batch', { alumnoId, claseIds: [claseId] })
    return res.data
  }

  const handleDelete = async (force: boolean) => {
    if (!deleting) return
    await api.delete(`/clases/${deleting.id}`, { params: force ? { force: true } : undefined })
    await refreshClases()
  }

  const handleExportHorario = async () => {
    if (!id) return
    await downloadExportedFile('/export/horario', { seccionId: id }, 'horario.xlsx')
  }

  const handleImportHorario = async (file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    const res = await api.post('/import/horario', formData, {
      params: { seccionId: id },
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    await refreshClases()
    return res.data
  }

  const handleInscribirMatricula = async () => {
    if (!seccion || !periodoActivo || claseIdsSinAmbiguedad.length === 0) return
    setInscribiendo(true)
    setResultado(null)
    try {
      const res = await api.post('/inscripciones/masiva', {
        trayectoId: seccion.trayectoId,
        sedePnfId: seccion.sedePnfId,
        periodoId: periodoActivo.id,
        claseIds: claseIdsSinAmbiguedad,
      })
      setResultado(res.data)
      await fetchInscripcionesYSuspensiones(clases)
    } catch (err) {
      toast.error(getErrorMessage(err, 'No se pudo inscribir la matrícula.'))
    } finally {
      setInscribiendo(false)
    }
  }

  const handleInscribirIndividual = async (data: { alumnoId: string; claseIds: string[] }) => {
    const res = await api.post('/inscripciones/batch', data)
    await fetchInscripcionesYSuspensiones(clases)
    return res.data
  }

  const handleDesinscribir = async (inscripcionId: string) => {
    await api.delete(`/inscripciones/${inscripcionId}`)
    // Actualiza solo el estado local: ya sabemos qué inscripción se quitó,
    // no hace falta re-pedir todo al servidor.
    setInscripcionesPorClase((prev) => {
      const next: Record<string, Inscripcion[]> = {}
      for (const [claseId, list] of Object.entries(prev)) {
        next[claseId] = list.filter((ins) => ins.id !== inscripcionId)
      }
      return next
    })
  }

  const handleSuspenderClase = async () => {
    if (!suspendingClase || !suspendFecha || !suspendMotivo) return
    setSuspending(true)
    try {
      const res = await api.post(`/clases/${suspendingClase.id}/suspender`, { fecha: suspendFecha, motivo: suspendMotivo })
      const nuevaSuspension: ClaseSuspendida = res.data
      // Actualiza solo la clase suspendida en vez de recargar todo.
      setSuspensionesPorClase((prev) => ({
        ...prev,
        [suspendingClase.id]: [...(prev[suspendingClase.id] ?? []), nuevaSuspension],
      }))
      toast.success('Clase suspendida correctamente.')
      setSuspendingClase(null)
      setSuspendFecha("")
      setSuspendMotivo("")
    } finally {
      setSuspending(false)
    }
  }

  const claseNombre = (claseId: string) => {
    const c = clases.find((cl) => cl.id === claseId)
    return c ? `${c.unidadCurricular?.nombre ?? 'Materia'} (${c.nombreGrupo})` : claseId
  }

  const alumnoNombre = (alumnoId: string) => {
    const ac = matricula.find((a) => a.alumnoId === alumnoId)
    return ac?.alumno?.nombreCompleto ?? alumnoId
  }

  if (loading) {
    return <DetailPageSkeleton />
  }

  if (!seccion) {
    return (
      <div className="space-y-6">
        <Button variant="ghost" onClick={() => navigate('/secciones')}>
          <ArrowLeft className="mr-2 h-4 w-4" /> Volver a Secciones
        </Button>
        <div className="text-center py-10 text-muted-foreground">Sección no encontrada.</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => navigate('/secciones')} className="-ml-2">
        <ArrowLeft className="mr-2 h-4 w-4" /> Volver a Secciones
      </Button>

      <PageHeader
        title={`Sección ${seccion.codigo}`}
        subtitle={`${seccion.trayecto?.nombre ?? seccion.trayectoId} — ${seccion.sedePnf?.pnf?.nombre ?? ''} (${seccion.sedePnf?.sede?.nombre ?? ''})`}
        icon={<Layers className="h-5 w-5" />}
        actions={canEdit && (
          <>
            <Button variant="outline" onClick={() => setIndividualModalOpen(true)} disabled={clases.length === 0} data-tour="seccion-inscribir-individual">
              <UserPlus className="mr-2 h-4 w-4" /> Inscribir alumnos
            </Button>
            <Button variant="outline" onClick={() => setConfirmingInscripcionMasiva(true)} disabled={inscribiendo || !periodoActivo || claseIdsSinAmbiguedad.length === 0} data-tour="seccion-inscribir-matricula">
              <Users className="mr-2 h-4 w-4" /> {inscribiendo ? 'Inscribiendo...' : 'Inscribir matrícula completa'}
            </Button>
            <Button className="bg-primary" onClick={() => { setEditing(null); setModalOpen(true) }} data-tour="seccion-agregar-clase">
              <Plus className="mr-2 h-4 w-4" /> Agregar Clase
            </Button>
          </>
        )}
      />

      <div className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 text-center">
          <p className="text-2xl font-bold tabular-nums">{matricula.length}</p>
          <p className="text-xs text-muted-foreground mt-0.5">En matrícula</p>
        </div>
        <div className="px-4 py-3 text-center">
          <p className="text-2xl font-bold tabular-nums text-success">{inscritosCount}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Inscritos</p>
        </div>
        <div className="px-4 py-3 text-center">
          <p className="text-2xl font-bold tabular-nums text-muted-foreground">{sinInscribirCount}</p>
          <p className="text-xs text-muted-foreground mt-0.5">Sin inscribir</p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Una Sección es una etiqueta administrativa (todo el trayecto de este PNF-sede) — los alumnos no se inscriben en la Sección directamente, se matriculan en cada Clase. "Inscribir matrícula completa" matricula automáticamente a los alumnos de esta matrícula en las materias que tienen un solo grupo; usa "Inscribir alumnos" para materias con varios grupos (por cupo) o para alumnos con materias pendientes de otro trayecto.
      </p>

      {canEdit && !periodoActivo && (
        <div className="rounded-md bg-muted border border-border p-3 text-sm text-muted-foreground flex items-center justify-between gap-3">
          <span>No hay período académico activo para esta sede-PNF.</span>
          <Button size="sm" variant="outline" onClick={() => setCrearPeriodoOpen(true)}>Crear período</Button>
        </div>
      )}

      {canEdit && periodoActivo && nadaQueInscribirMasivamente && (
        <div className="rounded-md bg-muted border border-border p-3 text-sm text-muted-foreground">
          "Inscribir matrícula completa" está deshabilitado porque ninguna materia de esta sección tiene un solo grupo — todas necesitan elegir grupo a mano. Use "Inscribir alumnos" para matricularlos.
        </div>
      )}

      {periodoActivo && (
        <p className="text-sm text-muted-foreground">Período activo: <span className="font-medium text-foreground">{periodoActivo.nombre}</span></p>
      )}

      {materiasConSubgrupos.length > 0 && (
        <div className="rounded-md bg-muted border border-border p-3 text-sm text-muted-foreground">
          Estas materias tienen varios grupos y deben asignarse manualmente con "Inscribir alumnos":{' '}
          {materiasConSubgrupos.map((g) => `${g[0].unidadCurricular?.nombre ?? 'Materia'} (${g.length} grupos)`).join(', ')}.
        </div>
      )}

      {resultado && (
        <Card className="border-primary/30">
          <CardContent className="space-y-2">
            <p className="text-sm">
              Alumnos encontrados: <span className="font-semibold">{resultado.alumnosEncontrados}</span> — Procesados: <span className="font-semibold">{resultado.procesados}</span> — Inscritos: <span className="font-semibold">{resultado.inscritos}</span> — Ya inscritos: <span className="font-semibold">{resultado.yaInscritas}</span>
            </p>
            {resultado.errores.length > 0 && (
              <ul className="text-sm text-muted-foreground list-disc pl-5">
                {resultado.errores.map((e, i) => (
                  <li key={i}>{alumnoNombre(e.alumnoId)} — {claseNombre(e.claseId)}: {e.motivo}</li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="shadow-md" data-tour="seccion-matricula">
        <CardHeader className="pb-4">
          <h2 className="text-lg font-semibold">Alumnos de esta matrícula ({matricula.length})</h2>
          <p className="text-xs text-muted-foreground">Alumnos cuyo trayecto oficial actual coincide con esta sección. La columna Estado indica si ya están inscritos en las clases (pertenecer a esta matrícula no es lo mismo que estar inscrito).</p>
        </CardHeader>
        <CardContent>
          {matricula.length === 0 ? (
            <p className="text-center py-6 text-sm text-muted-foreground">Ningún alumno tiene esta matrícula como trayecto oficial activo.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted">
                  <TableHead className="font-semibold">Alumno</TableHead>
                  <TableHead className="font-semibold">Cédula</TableHead>
                  <TableHead className="font-semibold">Estado</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {matricula.map((ac) => {
                  const inscritas = clasesInscritasPorAlumno.get(ac.alumnoId) ?? 0
                  return (
                    <TableRow key={ac.id}>
                      <TableCell className="font-medium"><TextoTruncado texto={ac.alumno?.nombreCompleto ?? ac.alumnoId} /></TableCell>
                      <TableCell className="text-sm text-muted-foreground">{ac.alumno?.ci ?? '—'}</TableCell>
                      <TableCell>
                        {inscritas > 0 ? (
                          <Badge className="bg-success/15 text-success hover:bg-success/15">
                            Inscrito{clases.length > 0 ? ` (${inscritas}/${clases.length})` : ''}
                          </Badge>
                        ) : (
                          <Badge variant="secondary">Sin inscribir</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-md">
        <CardHeader className="pb-4 flex flex-row items-center justify-between">
          <h2 className="text-lg font-semibold">Clases</h2>
          <div className="flex gap-2">
            <Button variant="outline" onClick={handleExportHorario} disabled={clases.length === 0}>
              Exportar horario
            </Button>
            {canEdit && (
            <ImportModal
              onImport={handleImportHorario}
              triggerLabel="Importar horario"
              title="Importar horario desde Excel"
              description="Columnas: seccion, materia, docenteCi, grupo, dia, horaInicio, horaFin, aula. Solo se aceptan filas de esta sección; cada fila se valida como si se creara la clase una por una (horario coherente y sin solapamiento), y las filas con error no se crean y quedan en el reporte."
              templateHeaders={["seccion", "materia", "docenteCi", "grupo", "dia", "horaInicio", "horaFin", "aula"]}
              templateFilename="plantilla-horario.csv"
              buttonLabel="Importar"
              renderResult={(result: { creadas: number; errores: { fila: number; motivo: string }[] }) => (
                <div className="text-sm space-y-1 ml-7">
                  <p>Clases creadas: {result.creadas}</p>
                  {result.creadas === 0 && result.errores.length === 0 && (
                    <p className="text-amber-800 dark:text-amber-400">El archivo no tenía filas para importar. Revise que los datos estén en la primera hoja.</p>
                  )}
                  {result.errores.length > 0 && (
                    <div className="text-destructive">
                      <p>Filas con error: {result.errores.length}</p>
                      <ul className="list-disc pl-5">
                        {result.errores.slice(0, 10).map((e, i) => (
                          <li key={i}>Fila {e.fila}: {e.motivo}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            />
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          {gruposPorMateria.length === 0 && (
            <p className="text-center py-8 text-muted-foreground">
              Esta sección aún no tiene clases. Use "Agregar Clase" (arriba) o "Importar horario" para cargarlas.
            </p>
          )}
          {gruposPorMateria.length > 0 && (
            <Tabs defaultValue="lista">
              <TabsList>
                <TabsTrigger value="lista">Lista</TabsTrigger>
                <TabsTrigger value="grilla">Grilla semanal</TabsTrigger>
              </TabsList>
              <TabsContent value="grilla">
                <WeeklyScheduleGrid
                  entries={scheduleEntries}
                  emptyMessage="Ninguna clase de esta sección tiene día/hora asignados todavía."
                />
              </TabsContent>
              <TabsContent value="lista">
                <div className="space-y-6">
                  {gruposPorMateria.map((grupo) => (
                    <Card key={grupo[0].ucId}>
                      <CardContent className="pt-6">
                        <div className="flex items-center gap-2 mb-2">
                          <h3 className="font-medium">{grupo[0].unidadCurricular?.nombre ?? '—'}</h3>
                          {grupo.length > 1 && <Badge variant="secondary">{grupo.length} grupos</Badge>}
                        </div>
                        <Table>
                          <TableHeader>
                            <TableRow className="bg-muted">
                              <TableHead className="font-semibold">Grupo</TableHead>
                              <TableHead className="font-semibold">Docente</TableHead>
                              <TableHead className="font-semibold">Día</TableHead>
                              <TableHead className="font-semibold">Hora</TableHead>
                              <TableHead className="font-semibold">Aula</TableHead>
                              <TableHead className="font-semibold">Inscritos</TableHead>
                              <TableHead className="font-semibold text-right">Acciones</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {grupo.map((c) => (
                              <TableRow key={c.id}>
                                <TableCell>
                                  <Badge variant="secondary" className="font-mono">{c.nombreGrupo}</Badge>
                                  {(suspensionesPorClase[c.id] ?? []).length > 0 && (
                                    <Badge variant="destructive" className="ml-1">
                                      {(suspensionesPorClase[c.id] ?? []).length} suspendida(s)
                                    </Badge>
                                  )}
                                  {(!c.diaSemana || !c.horaInicio || !c.horaFin) && (
                                    <Badge
                                      variant="outline"
                                      className="ml-1 border-amber-700 dark:border-amber-500 text-amber-800 dark:text-amber-400"
                                      title="Sin día/hora asignados: no aparece en la grilla de horario ni en Mis Clases del docente"
                                    >
                                      Sin horario
                                    </Badge>
                                  )}
                                </TableCell>
                                <TableCell className="text-sm text-muted-foreground">{c.docente?.nombreCompleto ?? '—'}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">{c.diaSemana ? DIA_LABEL[c.diaSemana] ?? c.diaSemana : '—'}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">{c.horaInicio && c.horaFin ? `${c.horaInicio.slice(0, 5)} - ${c.horaFin.slice(0, 5)}` : '—'}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">{c.aula ?? '—'}</TableCell>
                                <TableCell className="text-sm text-muted-foreground">
                                  {(inscripcionesPorClase[c.id] ?? []).length === 0 ? '—' : (
                                    <DropdownMenu>
                                      <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="sm" className="h-7 px-2">{(inscripcionesPorClase[c.id] ?? []).length} alumno(s)</Button>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="start">
                                        {(inscripcionesPorClase[c.id] ?? []).map((ins) => (
                                          <DropdownMenuItem key={ins.id} className="flex items-center justify-between gap-4" onSelect={(e) => e.preventDefault()}>
                                            <span>{ins.alumno?.nombreCompleto ?? ins.alumnoId}</span>
                                            {canUnenroll && (
                                              <button className="text-xs text-destructive" onClick={() => handleDesinscribir(ins.id)}>Quitar</button>
                                            )}
                                          </DropdownMenuItem>
                                        ))}
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  )}
                                </TableCell>
                                <TableCell className="text-right">
                                  {canEdit ? (
                                    <DropdownMenu>
                                      <DropdownMenuTrigger asChild>
                                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Más acciones"><MoreVertical className="h-4 w-4" /></Button>
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end">
                                        <DropdownMenuItem onClick={() => { setEditing(c); setModalOpen(true) }}>
                                          <Pencil className="mr-2 h-4 w-4" />
                                          Editar
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => { setSuspendingClase(c); setSuspendFecha(""); setSuspendMotivo("") }}>
                                          <CalendarOff className="mr-2 h-4 w-4" />
                                          Suspender clase
                                        </DropdownMenuItem>
                                        {canDeleteClase && (
                                          <DropdownMenuItem className="text-destructive" onClick={() => setDeleting(c)}>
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
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </TabsContent>
            </Tabs>
          )}
        </CardContent>
      </Card>

      <ClaseFormModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        onSubmit={editing ? handleEdit : handleCreate}
        trayectoId={seccion.trayectoId}
        sedePnfId={seccion.sedePnfId}
        turno={seccion.turno}
        initialData={editing ? {
          ucId: editing.ucId,
          docenteId: editing.docenteId,
          nombreGrupo: editing.nombreGrupo,
          diaSemana: editing.diaSemana ?? '',
          horaInicio: editing.horaInicio ?? '',
          horaFin: editing.horaFin ?? '',
          aula: editing.aula ?? '',
        } : undefined}
        isEditing={!!editing}
        claseId={editing?.id}
      />

      {repartoGrupos && (
        <RepartoGrupoModal
          open={!!repartoGrupos}
          onOpenChange={(v) => {
            if (!v) {
              setRepartoGrupos(null)
              fetchInscripcionesYSuspensiones(clases)
            }
          }}
          matricula={matricula}
          grupos={repartoGrupos}
          onSubmit={handleRepartoSubmit}
        />
      )}

      <InscripcionIndividualModal
        open={individualModalOpen}
        onOpenChange={setIndividualModalOpen}
        onSubmit={handleInscribirIndividual}
        clases={clasesDelTrayecto}
        sedePnfId={seccion.sedePnfId}
        trayectoNumero={seccion.trayecto?.numero}
      />

      {deleting && (
        <ImpactoBorradoModal
          open
          onOpenChange={(v) => { if (!v) setDeleting(null) }}
          endpoint="/clases"
          itemId={deleting.id}
          itemLabel={`la clase "${deleting.unidadCurricular?.nombre ?? 'Clase'} (${deleting.nombreGrupo})"`}
          onConfirm={handleDelete}
        />
      )}

      <Dialog open={!!suspendingClase} onOpenChange={(v) => { if (!v) setSuspendingClase(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Suspender clase</DialogTitle>
            <DialogDescription className="sr-only">Indique la fecha y el motivo de la suspensión.</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {suspendingClase?.unidadCurricular?.nombre} ({suspendingClase?.nombreGrupo})
          </p>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="suspend-fecha">Fecha</Label>
              <Input id="suspend-fecha" type="date" value={suspendFecha} onChange={(e) => setSuspendFecha(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="suspend-motivo">Motivo</Label>
              <Input id="suspend-motivo" placeholder="Ej. Feriado nacional" value={suspendMotivo} onChange={(e) => setSuspendMotivo(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendingClase(null)} disabled={suspending}>Cancelar</Button>
            <Button onClick={handleSuspenderClase} disabled={suspending || !suspendFecha || !suspendMotivo}>
              {suspending ? 'Suspendiendo...' : 'Suspender'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmingInscripcionMasiva} onOpenChange={setConfirmingInscripcionMasiva}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirmar inscripción masiva</DialogTitle>
            <DialogDescription className="sr-only">Revise cuántos alumnos y clases se inscribirán.</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Se va a intentar inscribir a <span className="font-semibold text-foreground">{matricula.length}</span> alumno(s) de la matrícula en <span className="font-semibold text-foreground">{claseIdsSinAmbiguedad.length}</span> clase(s) sin ambigüedad de grupo (considerando todo el trayecto, no solo esta Sección).
          </p>
          {materiasConSubgrupos.length > 0 && (
            <p className="text-sm text-muted-foreground">
              Quedan afuera de este paso, por tener más de un grupo, y deben asignarse a mano con "Inscribir alumnos": {materiasConSubgrupos.map((g) => `${g[0].unidadCurricular?.nombre ?? 'Materia'} (${g.length} grupos)`).join(', ')}.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmingInscripcionMasiva(false)} disabled={inscribiendo}>Cancelar</Button>
            <Button
              onClick={() => { setConfirmingInscripcionMasiva(false); handleInscribirMatricula() }}
              disabled={inscribiendo}
            >
              {inscribiendo ? 'Inscribiendo...' : 'Confirmar e inscribir'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CrearPeriodoRapidoModal
        open={crearPeriodoOpen}
        sedePnfId={seccion?.sedePnfId ?? ''}
        onOpenChange={setCrearPeriodoOpen}
        onCreated={async () => {
          setCrearPeriodoOpen(false)
          toast.success('Período creado.')
          await fetchData()
        }}
      />
    </div>
  )
}
