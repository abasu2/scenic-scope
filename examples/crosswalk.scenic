# A car drives up a street toward a pedestrian who is about to cross it, past a truck parked at
# the curb that may hide the pedestrian. crosswalk.dmp.json is a workspace with its views.
#
# Coordinates in metres, from above. The car (2 x 4.5) starts at the origin facing north (+y) at a
# constant speed, so it sweeps x in [-1, 1]. The truck (2.5 x 7) is parked at x = 3, covering
# x in [1.75, 4.25]. The pedestrian (0.5 x 0.5) stands on the curb at x = 5, facing west.
#
# The pedestrian's behavior is dynamic: it waits `delay` seconds, then walks west across the car's
# path at `walkSpeed`. The tool samples only the initial scene, so the views predict what happens
# next from the sampled speeds and delay, assuming the car doesn't brake:
#   - the car's front reaches the pedestrian at (gap - 2.5) / speed s and its rear clears them at
#     (gap + 2.5) / speed s;
#   - the pedestrian enters the car's path at delay + 3.75 / walkSpeed s and leaves it at
#     delay + 6.25 / walkSpeed s;
#   - the two overlap in time (a conflict), or the car or the pedestrian goes first.
# The view `hidden` is true when the truck blocks every sight line from the car's centre to the
# pedestrian, which agrees with Scenic's `ego can see ped`. (Bindings can't use `can see`, because
# Scenic forbids it at the top level of a program.) Under scenic.simulators.newtonian, which needs
# no map, the car and pedestrian move as the views predict.
#
# Stand-in classes so the program runs without a simulator model.
from scenic.core.dynamics.actions import Action

class Car:
    width: 2
    length: 4.5
    height: 1.5

class Truck:
    width: 2.5
    length: 7
    height: 3

class Pedestrian:
    width: 0.5
    length: 0.5
    height: 1.75

class SetWalkingSpeed(Action):
    """Walk straight ahead at a speed in m/s."""
    def __init__(self, speed):
        self.speed = speed
    def applyTo(self, agent, simulation):
        agent.velocity = Vector(0, self.speed).rotatedBy(agent.heading)

behavior Walk(speed):
    while True:
        take SetWalkingSpeed(speed)

behavior CrossAfter(delay, walkSpeed):
    do Walk(0) for delay seconds
    do Walk(walkSpeed)

gap = Range(15, 45)         # m from the car to the pedestrian's crossing line
delay = Range(0, 3)         # s the pedestrian waits before stepping off the curb
walkSpeed = Range(0.8, 1.8) # m/s

ego = new Car with speed Range(5, 15)  # m/s
ped = new Pedestrian at (5, gap), facing 90 deg,
        with behavior CrossAfter(delay, walkSpeed)
truck = new Truck at (3, Range(5, 50))  # parked somewhere along the block
