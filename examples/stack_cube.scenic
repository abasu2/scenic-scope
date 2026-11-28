# A Panda arm faces two 4 cm cubes, red cubeA and green cubeB, on the ground in front of it,
# as in ManiSkill's cube-stacking task. Adapted from a program for scenic.simulators.maniskill.model.
#
# Coordinates in metres; z is up. The robot's base sits at (-0.715, 0) on top of the ground,
# facing -x (yaw 3.14). Both cubes are placed on a 15 x 15 cm square centred at (-0.4, 0) on the
# ground's top surface.
#
# The tool samples only the initial scene, so the simulator-only properties (spawn_pos, uuid,
# jointAngles, targetPos, visualFileName, ...) are kept as plain properties and only recorded.
#
# Stand-in classes so the program runs without a simulator model. Their dimensions are
# placeholders for the ManiSkill model's: what matters to the scene distribution is that the
# robot base and camera are small enough not to overlap the cube square, and that the ground may
# touch the objects resting on it.
import numpy as np
import shapely

class ManiskillObject:
    name: ""
    uuid: ""
    spawn_pos: None       # where ManiSkill spawns the object, if not at its Scenic position
    kinematic: False
    visualFileName: None
    visualScale: (1, 1, 1)
    z_offset: 0

class Ground(ManiskillObject):
    width: 100
    length: 100
    height: 0.01
    allowCollisions: True # the robot and cubes rest on it

class Robot(ManiskillObject):
    width: 0.2            # roughly the Panda's base
    length: 0.2
    height: 0.2
    jointAngles: []       # 7 arm joints, then 2 gripper fingers

class Camera(ManiskillObject):
    width: 0.05
    length: 0.05
    height: 0.05
    targetPos: (0, 0, 0)  # the point the camera looks at

class Cube(ManiskillObject):
    shape: BoxShape()
    width: 0.04
    length: 0.04
    height: 0.04
    color: [1, 1, 1, 1]

ground = new Ground with position (0, 0, 0), with width 100
panda_initial_qpos_noise = 0.02
jointAngles = [ 0.0, np.pi / 8, 0, -np.pi * 5 / 8, 0, np.pi * 3 / 4, np.pi / 4, 0.04, 0.04]
jointRanges = [Range(joint-panda_initial_qpos_noise, joint+panda_initial_qpos_noise) for joint in jointAngles]
jointRanges[-2:] = [0.04, 0.04]
ego = new Robot on (-0.715, 0, ground.height / 2),
    with yaw 3.14,
    with spawn_pos (0, 0, 0),
    with uuid "panda",
    with jointAngles jointRanges,
    with name "panda"
camera = new Camera offset by (2,0,2), with targetPos (0.0, 0.0, 0.0)
cube_region = RectangularRegion(
    (-0.4, 0., ground.height / 2),
    heading=0,
    width=0.15,
    length=0.15,
)
# cubeA = new Cube on table,
cubeA = new Cube on cube_region,
    with color [1,0,0,1],
    with shape BoxShape(),
    with width 0.04,
    with height 0.04,
    with length 0.04,
    with name "cubeA",
    # Uniform half the time, diagonal half (30-60 degrees mod 90), which
    # falsification found harder.
    with yaw Options({Range(0, 360 deg): 0.5,
                      Range(30 deg, 60 deg) + 90 deg * DiscreteRange(0, 3): 0.5}),
# cubeB = new Cube on table,
cubeB = new Cube on cube_region,
    with color [0,1,0,1],
    with shape BoxShape(),
    with width 0.04,
    with height 0.04,
    with length 0.04,
    with name "cubeB",
    with yaw Range(0, 360 deg),
# Scenic 3.1.1 has no 'minimum distance from cubeA to cubeB' ('distance from' measures between
# centres), so the gap between the cube surfaces is computed directly.
def surfaceGap(a, b):
    """The distance between the surfaces of two upright boxes of equal height resting on the same
    plane, which is the distance between their footprints."""
    footprint = lambda box: shapely.Polygon([(c.x, c.y) for c in box.corners[:4]])
    return footprint(a).distance(footprint(b))

require surfaceGap(cubeA, cubeB) > 0.01
# Half the time, cube A starts near the robot base, which falsification found harder.
# (The base is at the origin in the simulator, whatever the robot's Scenic position.)
require[0.5] (distance from cubeA to (0, 0, cubeA.position.z)) <= 0.4
# Half the time, the cube centres start within 7 cm of each other, which falsification found
# harder. (Cube surfaces are still at least 1 cm apart, from the hard requirement above.)
require[0.5] (distance from cubeA to cubeB) < 0.07
terminate after 100 steps
