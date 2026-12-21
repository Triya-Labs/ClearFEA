# The host of bench-20261221T0703Z-4354

The host benchmark `bench-20261221T0703Z-4354` (M23.4a, ADR-324; committed by M23.4b, ADR-377) ran on 2026-12-21 for 22 minutes through a server with one host checking in. The other files in this folder are the run's own, byte for byte as it wrote them. This file is the host they were measured on, as its operator gave it.

| | |
| --- | --- |
| Processors | 8 |
| Memory | 15.6 GiB |
| Slot table | `standard cpus=5 memory=10g; light cpus=2 memory=4g` |
| Standard slot | 5 CPUs, 10.00 GiB: every solve |
| Light slot | 2 CPUs, 4.00 GiB: every import, preparation, mesh and report, under gVisor (`runsc`, M24.18) |
| Benchmark harness | the workbench at commit e0acc20 |
| Estimator the estimates were made by | version 8 |

The sizes were chosen for this table's Standard slot of 10.00 GiB and Light slot of 4.00 GiB (M23.4c, ADR-352): PaStiX's tetrahedral rows ran at 6.0, 4.0, 3.3 and 2.9 mm and its hexahedral rows at 4.6, 3.5 and 3.0 mm, the modal rows and the other solvers' rows at the full set's sizes (`results.md`'s first table).
