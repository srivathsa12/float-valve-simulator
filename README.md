# Float valve simulator

A 3D simulation of a float-operated water valve, the part that stops a water tank from overflowing.

**Live demo:** https://float-valve-simulator.vercel.app

![The simulator filling a tank](docs/simple.png)

## What it shows

Water fills the tank and lifts a hollow ball. The ball turns an arm, and the arm pushes a plug onto the water inlet. When the tank is full, the water stops by itself.

You can try four situations:

| Button | What happens |
|---|---|
| Fill the tank | The ball rises and slowly shuts the valve |
| Open the tap | The level drops, so the valve opens again |
| High pressure | The water pushes harder than the ball can, and the tank overflows |
| Shaking valve | With little hinge friction, the valve opens and closes about 8 times a second |

Press **Show me how it works** for a six-step tour. Drag the tank to turn it.

## Inside the valve

![Cut-open view of the valve](docs/valve.png)

## More detail

The **More detail** button adds:

- live graphs of depth, flow and pressure, with replay
- sizes of the tank, ball, arm and nozzle that you can change
- a shake map, made from 120 short simulations, showing when the valve is unstable
- a choice of two flow laws: valve shape, or the curve from the 2015 paper
- data export as a CSV file

![Detailed mode with the shake map](docs/detail.png)

## The physics

| Part | Equation |
|---|---|
| Water in the tank | `dV/dt = Qin - Qout - Qover` |
| Flow through the valve | `Qin = Cd · A(θ) · √(2P/ρ)` |
| Push on the ball | `Fb = ρ g π d² (3R - d) / 3` |
| Turning of the arm | `I dω/dt = buoyancy - weight - water pressure - friction + stops` (as torques) |
| Supply hose | the water has inertia and the hose stretches a little, which causes the shaking |

The equations are solved with the RK4 method at a fixed step of 0.5 ms.

## Run it on your computer

There is nothing to install or build. Download the repo and start a small web server in the folder:

```bash
git clone https://github.com/srivathsa12/float-valve-simulator.git
cd float-valve-simulator
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Run the checks

Twelve checks compare the solver with hand formulas, such as the shut-off depth and the volume of water. They need [Node.js](https://nodejs.org):

```bash
node tests/test.js
```

## Files

```
index.html       page layout
css/style.css    styling
js/kernel.js     the physics and the solver
js/verify.js     the 12 checks
js/scene.js      the 3D model
js/app.js        buttons, sliders and graphs
tests/test.js    runs the checks in the terminal
```

## Limits

- The sizes are examples, not measurements of a real tank.
- The model has not been fitted to a real valve. Treat the shaking as a trend, not an exact prediction.
- The ripples and splashes are only for looks. The physics uses a flat water surface.

## Credits

- Paper: M. De Marchis, B. Milici and G. Freni, [Pressure-Discharge Law of Local Tanks Connected to a Water Distribution Network](https://www.mdpi.com/2073-4441/7/9/4701), *Water*, 2015
- 3D drawing: [three.js](https://threejs.org) (MIT licence)
- Font: [Geist](https://github.com/vercel/geist-font) (SIL Open Font Licence)
