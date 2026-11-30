# A simple program with a car facing a pedestrian with a random distance and random heading.

# Stand-in classes so the program runs without a simulator model.
class Car: pass
class Pedestrian: pass

ego = new Car
d = Options({1: 0.2, 2: 0.5, 3: 0.3})   # distance to ped
c = Options({90 deg: 0.5, 0 deg: 0.5})  # crossing or walking along
ped = new Pedestrian ahead of ego by d,
        facing c relative to ego.heading
