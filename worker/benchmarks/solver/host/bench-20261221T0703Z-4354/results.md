Benchmark bench-20261221T0703Z-4354, 2026-12-21: 22 minutes.

The sizes are chosen for a Standard slot of 10.00 GiB and a Light slot of 4.00 GiB: the smallest of each class in the slot tables that 1 host checked in.

A row keeps its key from the full set; its size and elements here are what was run.

| Row | Full set mm | Run at mm | Elements, about | Estimated peak GiB | Why |
| --- | ---: | ---: | ---: | ---: | --- |
| pastix-15k | 5.4 | 6 | 11000 | 0.47 | coarser by the ratio of its law's largest, 1.12 |
| pastix-50k | 3.6 | 4 | 37000 | 1.88 | coarser by the ratio of its law's largest, 1.12 |
| pastix-50k-t2 | 3.6 | 4 | 37000 | 1.88 | coarser by the ratio of its law's largest, 1.12 |
| hex-4 | 4 | 4.6 | 5300 | 1.23 | coarser by the ratio of its law's largest, 1.15 |
| pastix-90k | 3 | 3.3 | 65900 | 3.88 | coarser by the ratio of its law's largest, 1.12 |
| hex-3 | 3 | 3.5 | 12600 | 3.43 | coarser by the ratio of its law's largest, 1.15 |
| pastix-130k | 2.6 | 2.9 | 97000 | 6.37 | the largest its law's solve may be in the Standard slot's memory, by the estimate's margin |
| pastix-130k-t2 | 2.6 | 2.9 | 97000 | 6.37 | the largest its law's solve may be in the Standard slot's memory, by the estimate's margin |
| hex-2.6 | 2.6 | 3 | 19700 | 5.93 | the largest its law's solve may be in the Standard slot's memory, by the estimate's margin |
| modal-15k | 5.4 | 5.4 | 15000 | 0.52 | as in the full set |
| spooles-25k | 4.6 | 4.6 | 24300 | 0.86 | as in the full set |
| modal-25k | 4.6 | 4.6 | 24300 | 0.91 | as in the full set |
| cholesky-50k | 3.6 | 3.6 | 50700 | 0.37 | as in the full set |
| scaling-50k | 3.6 | 3.6 | 50700 | 0.37 | as in the full set |

Filler meshes: 6.2 mm (order 2), 5 mm (order 2), 4.2 mm (order 2), 3.4 mm (order 2), 2.8 mm (order 2), 2.4 mm (order 2), 2.2 mm (order 2), 2 mm (order 2), 3.2 mm (order 1), 2.5 mm (order 1), 2 mm (order 1), 1.7 mm (order 1), 1.5 mm (order 1), 1.3 mm (order 1).

Stored runs of the system space, estimate against actual (no solver time):

| Part | Analysis | Solver | Elements | Nodes | Estimate s | Measured s | Estimate / measured | Estimate GiB | Peak GiB | Estimate / peak |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| bimetal-strip | linear_static | pastix | 7439 | 15761 | 7 | 26 | 0.27 | 0.47 | 0.43 | 1.10 |
| bonded-assembly | linear_static | pastix | 6469 | 11456 | 5 | 16 | 0.31 | 0.35 | 0.29 | 1.19 |
| bracket | linear_static | pastix | 26350 | 44231 | 30 | 34 | 0.88 | 1.53 | 1.13 | 1.35 |
| cantilever-frequencies | modal | spooles | 2989 | 5895 | 5 | 13 | 0.38 | 0.17 | 0.14 | 1.22 |
| flanged-pipe | thermal_stress | pastix | 14896 | 24773 | 13 | 27 | 0.48 | 0.77 | 0.74 | 1.04 |
| heat-sink | steady_thermal | pastix | 13020 | 25262 | 13 | 14 | 0.93 | 0.79 | 0.18 | 4.47 |
| lifting-lug | linear_static | pastix | 9900 | 18211 | 8 | 17 | 0.47 | 0.55 | 0.39 | 1.41 |
| nozzle-on-shell | linear_static | pastix | 23812 | 47881 | 33 | 30 | 1.10 | 1.68 | 1.01 | 1.66 |
| plate-with-hole | linear_static | pastix | 25233 | 45760 | 31 | 32 | 0.97 | 1.59 | 1.09 | 1.46 |
| rotating-disc | linear_static | pastix | 5506 | 11025 | 5 | 16 | 0.31 | 0.34 | 0.24 | 1.38 |
| saddle-vessel | linear_static | pastix | 20256 | 39765 | 25 | 39 | 0.64 | 1.34 | 0.83 | 1.62 |
| stepped-shaft | linear_static | pastix | 6089 | 16872 | 11 | 24 | 0.46 | 0.68 | 0.69 | 1.00 |
| A | linear_static | pastix | 79882 | 160834 | 221 | 125 | 1.77 | 7.77 | 3.45 | 2.25 |
| B | thermal_stress | pastix | 26481 | 41957 | 27 | 50 | 0.54 | 1.43 | 1.33 | 1.08 |
| V-01 | linear_static | pastix | 11181 | 19766 | 9 | 18 | 0.50 | 0.60 | 0.52 | 1.16 |
| V-02 | linear_static | pastix | 7201 | 12480 | 5 | 16 | 0.31 | 0.38 | 0.33 | 1.12 |
| V-03 | linear_static | pastix | 4242 | 8497 | 4 | 16 | 0.25 | 0.27 | 0.20 | 1.33 |
| V-04 | linear_static | pastix | 25530 | 39344 | 25 | 33 | 0.76 | 1.32 | 1.23 | 1.08 |
| V-05 | linear_static | pastix | 5798 | 10759 | 4 | 17 | 0.24 | 0.33 | 0.29 | 1.15 |
| V-06 | linear_static | pastix | 2843 | 5654 | 3 | 12 | 0.25 | 0.20 | 0.16 | 1.23 |
| V-07 | linear_static | pastix | 1354 | 2476 | 2 | 11 | 0.18 | 0.14 | 0.13 | 1.07 |
| V-08 | linear_static | pastix | 420 | 945 | 2 | 10 | 0.20 | 0.11 | 0.09 | 1.22 |
| V-09 | linear_static | pastix | 1005 | 1980 | 2 | 11 | 0.18 | 0.13 | 0.12 | 1.09 |
| V-10 | linear_static | pastix | 3673 | 6716 | 3 | 15 | 0.20 | 0.22 | 0.20 | 1.10 |
| V-11 | linear_static | pastix | 11080 | 18828 | 9 | 21 | 0.43 | 0.57 | 0.50 | 1.14 |
| V-12 | linear_static | pastix | 1851 | 3709 | 2 | 12 | 0.17 | 0.16 | 0.13 | 1.18 |
| V-13 | steady_thermal | pastix | 823 | 1564 | 2 | 10 | 0.20 | 0.12 | 0.09 | 1.31 |
| V-14 | steady_thermal | pastix | 1464 | 2752 | 2 | 11 | 0.18 | 0.14 | 0.09 | 1.53 |
| V-15 | steady_thermal | pastix | 823 | 1564 | 2 | 11 | 0.18 | 0.12 | 0.09 | 1.31 |
| V-16 | steady_thermal | pastix | 3012 | 5560 | 3 | 12 | 0.25 | 0.20 | 0.11 | 1.83 |
| V-17 | steady_thermal | pastix | 823 | 1564 | 2 | 11 | 0.18 | 0.12 | 0.09 | 1.29 |
| V-18 | thermal_stress | pastix | 1464 | 2752 | 2 | 12 | 0.17 | 0.14 | 0.14 | 1.03 |
| V-19 | thermal_stress | pastix | 753 | 1458 | 2 | 12 | 0.17 | 0.12 | 0.11 | 1.10 |
| V-20 | modal | spooles | 9781 | 19229 | 26 | 19 | 1.37 | 0.45 | 0.26 | 1.71 |
| V-21 | modal | spooles | 9781 | 19229 | 21 | 16 | 1.31 | 0.45 | 0.26 | 1.70 |
| V-22 | modal | spooles | 9781 | 19229 | 32 | 23 | 1.39 | 0.46 | 0.27 | 1.67 |
| V-23 | linear_static | pastix | 17011 | 27336 | 15 | 28 | 0.54 | 0.86 | 0.80 | 1.08 |
| V-24 | linear_static | pastix | 362 | 831 | 2 | 10 | 0.20 | 0.11 | 0.09 | 1.21 |
| V-25 | linear_static | pastix | 1005 | 1980 | 2 | 11 | 0.18 | 0.13 | 0.12 | 1.08 |
| V-26 | linear_static | pastix | 822 | 353 | 1 | 8 | 0.12 | 0.11 | 0.09 | 1.21 |
| V-27 | steady_thermal | pastix | 11655 | 19563 | 9 | 19 | 0.47 | 0.59 | 0.16 | 3.79 |
| V-28 | linear_static | pastix | 823 | 1874 | 2 | 10 | 0.20 | 0.13 | 0.11 | 1.17 |
| V-29 | linear_static | pastix | 823 | 1874 | 2 | 11 | 0.18 | 0.13 | 0.11 | 1.18 |
| V-30 | linear_static | pastix | 11233 | 19828 | 9 | 21 | 0.43 | 0.60 | 0.52 | 1.16 |
| V-31 | linear_static | pastix | 3004 | 5841 | 3 | 15 | 0.20 | 0.22 | 0.20 | 1.06 |
| V-32 | linear_static | pastix | 4202 | 8241 | 4 | 18 | 0.22 | 0.28 | 0.28 | 1.01 |
| V-33 | linear_static | pastix | 2280 | 12844 | 10 | 17 | 0.59 | 0.59 | 0.50 | 1.20 |
| V-34 | linear_static | pastix | 1600 | 10437 | 7 | 17 | 0.41 | 0.48 | 0.34 | 1.41 |
| V-35 | modal | spooles | 1600 | 10437 | 18 | 16 | 1.12 | 0.35 | 0.23 | 1.54 |
| V-36 | linear_static | pastix | 222 | 1232 | 2 | 12 | 0.17 | 0.13 | 0.11 | 1.16 |
| V-37 | steady_thermal | pastix | 144 | 861 | 2 | 11 | 0.18 | 0.12 | 0.09 | 1.31 |
| V-38 | steady_thermal | pastix | 912 | 4775 | 3 | 12 | 0.25 | 0.24 | 0.11 | 2.18 |
| V-39 | linear_static | pastix | 7549 | 13067 | 6 | 16 | 0.38 | 0.39 | 0.35 | 1.13 |
| V-40 | linear_static | pastix | 11199 | 22753 | 11 | 20 | 0.55 | 0.70 | 0.40 | 1.73 |
| V-41 | linear_static | pastix | 20326 | 31952 | 18 | 40 | 0.45 | 1.03 | 1.00 | 1.03 |
| V-42 | steady_thermal | pastix | 2776 | 5190 | 2 | 10 | 0.20 | 0.19 | 0.11 | 1.79 |
| V-43 | modal | spooles | 3271 | 6626 | 6 | 13 | 0.46 | 0.18 | 0.13 | 1.36 |
| V-44 | modal | spooles | 3271 | 6626 | 7 | 12 | 0.58 | 0.18 | 0.14 | 1.28 |
| V-45 | thermal_stress | pastix | 5976 | 10221 | 4 | 15 | 0.27 | 0.31 | 0.29 | 1.07 |
| V-46 | linear_static | pastix | 6880 | 30783 | 35 | 41 | 0.85 | 1.64 | 1.62 | 1.01 |
| V-47 | linear_static | pastix | 3306 | 18202 | 16 | 18 | 0.89 | 0.88 | 0.70 | 1.25 |
| V-48 | linear_static | pastix | 1946 | 3677 | 2 | 13 | 0.15 | 0.16 | 0.14 | 1.12 |
| V-49 | linear_static | pastix | 5798 | 10759 | 4 | 32 | 0.12 | 0.33 | 0.29 | 1.15 |
| V-50 | linear_static | pastix | 6586 | 12834 | 5 | 76 | 0.07 | 0.39 | 0.29 | 1.31 |
| V-51 | linear_static | pastix | 7149 | 12358 | 5 | 20 | 0.25 | 0.37 | 0.33 | 1.13 |
| V-52 | linear_static | pastix | 1024 | 6219 | 4 | 17 | 0.24 | 0.29 | 0.25 | 1.17 |
| V-53 | steady_thermal | pastix | 823 | 1564 | 2 | 10 | 0.20 | 0.12 | 0.09 | 1.34 |
| V-54 | linear_static | pastix | 7149 | 12358 | 5 | 15 | 0.33 | 0.37 | 0.33 | 1.13 |
| V-55 | linear_static | pastix | 6534 | 11323 | 13 | 35 | 0.37 | 0.34 | 0.36 | 0.95 |

The block's solves on one thread (tetrahedra, then hexahedra):

| Part | Analysis | Solver | Elements | Nodes | Estimate s | Measured s | Estimate / measured | Estimate GiB | Peak GiB | Estimate / peak |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| pastix-15k | linear_static | pastix | 12118 | 18920 | 9 | 14 | 0.64 | 0.57 | 0.60 | 0.96 |
| pastix-50k | linear_static | pastix | 36976 | 54949 | 41 | 30 | 1.37 | 1.99 | 2.06 | 0.97 |
| pastix-90k | linear_static | pastix | 68833 | 100102 | 105 | 48 | 2.19 | 4.23 | 4.37 | 0.97 |
| pastix-130k | linear_static | pastix | 98179 | 141179 | 180 | 86 | 2.09 | 6.57 | 6.76 | 0.97 |
| modal-15k | modal | spooles | 16121 | 24884 | 57 | 28 | 2.04 | 0.62 | 0.60 | 1.03 |
| spooles-25k | linear_static | spooles | 24843 | 37580 | 57 | 33 | 1.73 | 0.95 | 0.94 | 1.01 |
| modal-25k | modal | spooles | 24843 | 37580 | 120 | 44 | 2.73 | 1.01 | 0.96 | 1.05 |
| cholesky-50k | linear_static | iterative_cholesky | 50286 | 73775 | 41 | 31 | 1.32 | 0.38 | 0.34 | 1.12 |
| scaling-50k | linear_static | iterative_scaling | 50286 | 73775 | 67 | 35 | 1.91 | 0.38 | 0.34 | 1.11 |
| hex-4 | linear_static | pastix | 5324 | 24311 | 24 | 16 | 1.50 | 1.23 | 1.29 | 0.95 |
| hex-3 | linear_static | pastix | 11774 | 52200 | 78 | 30 | 2.60 | 3.15 | 3.26 | 0.97 |
| hex-2.6 | linear_static | pastix | 18513 | 80852 | 155 | 47 | 3.30 | 5.50 | 5.57 | 0.99 |

PaStiX on one and two threads, with every slot busy (ADR-321 reading 8):

| Mesh | Elements | 1 thread s | 2 threads s | Saved | Displacement apart | Von Mises apart |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 mm | 36976 | 30 | 23 | 23 % | 0.0e+00 | 0.0e+00 |
| 2.9 mm | 98179 | 86 | 54 | 37 % | 0.0e+00 | 0.0e+00 |

The examples once more on a finer mesh:

| Part | Analysis | Solver | Elements | Nodes | Estimate s | Measured s | Estimate / measured | Estimate GiB | Peak GiB | Estimate / peak |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| plate-with-hole | linear_static | pastix | 43570 | 76772 | 69 | 25 | 2.76 | 3.02 | 2.00 | 1.51 |
| nozzle-on-shell | linear_static | pastix | 38617 | 77109 | 70 | 25 | 2.80 | 3.04 | 1.62 | 1.88 |
| flanged-pipe | thermal_stress | pastix | 27373 | 43912 | 29 | 25 | 1.16 | 1.51 | 1.35 | 1.12 |
| lifting-lug | linear_static | pastix | 18419 | 32152 | 18 | 16 | 1.12 | 1.04 | 0.69 | 1.51 |
| saddle-vessel | linear_static | pastix | 33636 | 64740 | 53 | 32 | 1.66 | 2.44 | 1.42 | 1.72 |
| bracket | linear_static | pastix | 46985 | 76261 | 68 | 29 | 2.34 | 3.00 | 2.15 | 1.40 |
| stepped-shaft | linear_static | pastix | 10027 | 28193 | 25 | 17 | 1.47 | 1.26 | 1.28 | 0.99 |
| cantilever-frequencies | modal | spooles | 5028 | 9678 | 9 | 11 | 0.82 | 0.24 | 0.18 | 1.34 |
| heat-sink | steady_thermal | pastix | 19991 | 38744 | 24 | 14 | 1.71 | 1.30 | 0.22 | 5.88 |
| bimetal-strip | linear_static | pastix | 13230 | 26366 | 14 | 22 | 0.64 | 0.83 | 0.63 | 1.32 |
| bonded-assembly | linear_static | pastix | 11727 | 20190 | 10 | 17 | 0.59 | 0.61 | 0.49 | 1.26 |
| rotating-disc | linear_static | pastix | 9000 | 17388 | 8 | 12 | 0.67 | 0.52 | 0.35 | 1.48 |

Mesh jobs in the Light slot:

| Mesh | Method | Order | Elements | Nodes | Mesh s |
| --- | --- | ---: | ---: | ---: | ---: |
| pastix-15k | tetrahedra | 2 | 12118 | 18920 | 9 |
| pastix-50k | tetrahedra | 2 | 36976 | 54949 | 9 |
| filler | tetrahedra | 2 | 106968 | 153538 | 16 |
| filler | tetrahedra | 2 | 32386 | 48355 | 9 |
| filler | tetrahedra | 2 | 12101 | 18891 | 8 |
| filler | tetrahedra | 2 | 19048 | 29055 | 8 |
| filler | tetrahedra | 2 | 62357 | 91054 | 12 |
| hex-4 | hexahedra | 2 | 5324 | 24311 | 8 |
| pastix-90k | tetrahedra | 2 | 68833 | 100102 | 13 |
| hex-3 | hexahedra | 2 | 11774 | 52200 | 9 |
| filler | tetrahedra | 1 | 74982 | 14499 | 10 |
| filler | tetrahedra | 1 | 146202 | 27149 | 13 |
| pastix-130k | tetrahedra | 2 | 98179 | 141179 | 15 |
| filler | tetrahedra | 2 | 168032 | 238305 | 18 |
| filler | tetrahedra | 1 | 462760 | 82017 | 25 |
| filler | tetrahedra | 1 | 676060 | 118457 | 36 |
| hex-2.6 | hexahedra | 2 | 18513 | 80852 | 10 |
| filler | tetrahedra | 1 |  |  | 25 |
| filler | tetrahedra | 2 | 283263 | 397299 | 26 |
| filler | tetrahedra | 1 | 283263 | 51177 | 17 |
| modal-15k | tetrahedra | 2 | 16121 | 24884 | 8 |
| spooles-25k | tetrahedra | 2 | 24843 | 37580 | 10 |
| filler | tetrahedra | 1 | 74982 | 14499 | 9 |
| cholesky-50k | tetrahedra | 2 | 50286 | 73775 | 9 |
| filler | tetrahedra | 2 | 106968 | 153538 | 13 |
| filler | tetrahedra | 2 | 32386 | 48355 | 10 |
| filler | tetrahedra | 2 | 19048 | 29055 | 10 |
| filler | tetrahedra | 2 | 12101 | 18891 | 8 |
| plate-with-hole | tetrahedra | 2 | 43570 | 76772 | 13 |
| nozzle-on-shell | tetrahedra | 2 | 38617 | 77109 | 12 |
| flanged-pipe | tetrahedra | 2 | 27373 | 43912 | 9 |
| lifting-lug | tetrahedra | 2 | 18419 | 32152 | 9 |
| saddle-vessel | tetrahedra | 2 | 33636 | 64740 | 11 |
| bracket | tetrahedra | 2 | 46985 | 76261 | 11 |
| stepped-shaft | mixed | 2 | 10027 | 28193 | 9 |
| cantilever-frequencies | tetrahedra | 2 | 5028 | 9678 | 7 |
| heat-sink | tetrahedra | 2 | 19991 | 38744 | 9 |
| bimetal-strip | tetrahedra | 2 | 13230 | 26366 | 8 |
| bonded-assembly | tetrahedra | 2 | 11727 | 20190 | 11 |
| rotating-disc | tetrahedra | 2 | 9000 | 17388 | 8 |
| filler | tetrahedra | 2 | 62357 | 91054 | 11 |
